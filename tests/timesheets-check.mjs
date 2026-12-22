// node tests/timesheets-check.mjs : checks for the Manager Gusto Timesheets page (timesheets.html).
// Runs the page's pure logic (<script id="ts-core">) and demo data (<script id="ts-demo">) in a vm,
// plus static checks on the file. Synthetic data only; nothing here reads or writes the database.
// Exit 0 = safe to push. Any FAIL = do not push; fix first.
//
// The whole run happens with the machine clock set to New Zealand time, so any place that leans on the
// viewer's own time zone instead of the row's company zone (America/Los_Angeles for California,
// America/New_York for Wizard Trees NY) shows up as a failure.
process.env.TZ = 'Pacific/Auckland';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'timesheets.html');   // optional path, for checking a copy
const src = fs.readFileSync(FILE, 'utf8');
let bad = 0, count = 0;
const say = (ok, m) => { count++; console.log((ok ? '  PASS  ' : '  FAIL  ') + m); if (!ok) bad++; };
const J = x => JSON.stringify(x);
function check(name, fn) {
  try { const r = fn(); say(r !== false, name); }
  catch (e) { say(false, name + '\n          ' + String((e && e.message) || e).split('\n').slice(0, 3).join('\n          ')); }
}
// the same for a check that has to wait (the page's own async code run with stand-ins), awaited in order (2026-10-30)
async function acheck(name, fn) {
  try { const r = await fn(); say(r !== false, name); }
  catch (e) { say(false, name + '\n          ' + String((e && e.message) || e).split('\n').slice(0, 3).join('\n          ')); }
}
function eq(got, want, what) { if (J(got) !== J(want)) throw new Error((what ? what + ': ' : '') + 'got ' + J(got) + ', want ' + J(want)); }
function ok(cond, what) { if (!cond) throw new Error(what || 'condition failed'); }

// ---------------------------------------------------------------------------------------------
// 0. load the blocks
// ---------------------------------------------------------------------------------------------
const block = id => {
  const m = src.match(new RegExp('<script id="' + id + '">([\\s\\S]*?)</script>'));
  if (!m) throw new Error('no <script id="' + id + '"> block');
  return m[1];
};
const ctx = vm.createContext({ window: {} });
vm.runInContext(block('ts-core'), ctx, { filename: 'ts-core' });
vm.runInContext(block('ts-demo'), ctx, { filename: 'ts-demo' });
const C = ctx.window.TSCore, D = ctx.window.TSDemo;
console.log('timesheets.html checks (machine TZ ' + process.env.TZ + ')');

// ---------------------------------------------------------------------------------------------
// 1. the file is whole and every inline script parses
// ---------------------------------------------------------------------------------------------
check(`file is complete (${(src.length / 1024).toFixed(0)} KB, ends with </html>)`, () => /<\/html>\s*$/i.test(src) && src.length > 40_000);
{
  const scripts = [...src.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const tmp = path.join(os.tmpdir(), `ts-inline-${process.pid}.js`);
  fs.writeFileSync(tmp, scripts.join('\n;\n'));
  try { execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' }); say(true, `${scripts.length} inline scripts parse`); }
  catch (e) { say(false, 'inline script syntax error:\n' + String(e.stderr || e.message).split('\n').slice(0, 6).join('\n')); }
  finally { fs.rmSync(tmp, { force: true }); }
}
check('TSCore and TSDemo load in a vm with no DOM', () => !!C && !!D && typeof C.groupByDay === 'function' && typeof D.build === 'function');

// ---------------------------------------------------------------------------------------------
// 2. static rules
// ---------------------------------------------------------------------------------------------
const markup = src.replace(/<script[\s\S]*?<\/script>/g, '');
const outsideCore = src.replace(block('ts-core'), '');
check('no em dash characters anywhere in the file', () => {
  const at = src.indexOf('—');
  ok(at < 0, 'em dash at offset ' + at + ': ' + J(src.slice(Math.max(0, at - 40), at + 20)));
  ok(!/&mdash;|\\u2014/i.test(src), 'escaped em dash (&mdash; or \\u2014) found');
});
check('never calls is_staff (access is the ts_access allowlist via ts_me)', () => ok(!/is_staff/.test(src), 'is_staff found'));
check("after sign-in it asks ts_me()", () => ok(/sb\.rpc\('ts_me'\)/.test(src), "no sb.rpc('ts_me')"));
check('admin RPCs use the spec names and argument names', () => {
  ok(/sb\.rpc\('ts_admin_list'\)/.test(src), 'ts_admin_list');
  ok(/sb\.rpc\('ts_admin_save_user', \{ p_email: [^}]*p_is_admin: [^}]*p_active: [^}]*p_note: [^}]*p_grants: /.test(src), 'ts_admin_save_user args');
  ok(/sb\.rpc\('ts_admin_delete_user', \{ p_email: /.test(src), 'ts_admin_delete_user args');
});
check('reads the ts_ tables, paging ts_days 1000 rows at a time', () => {
  for (const t of ['ts_companies', 'ts_people', 'ts_days']) ok(src.includes(`sb.from('${t}')`), t);
  ok(/\.range\(i, i \+ 999\)/.test(src), 'no .range(i, i + 999) paging');
});
check('sign-in matches the labor tracker (same project, key, Google client, local sign-out)', () => {
  ok(src.includes("'https://dhiqhgtmelxwelyoowle.supabase.co'"), 'SB_URL');
  ok(src.includes("'sb_publishable_FtScmtn1C0tE1bwUsavJFg_koiVEu14'"), 'SB_KEY');
  ok(src.includes("'168134930971-2au6foq8njul8tjja6a2v306mt10r45i.apps.googleusercontent.com'"), 'GOOGLE_CLIENT_ID');
  ok(src.includes("AUTH_DOMAIN = 'wizardtrees.com'"), 'hd wizardtrees.com');
  ok(/signInWithIdToken\(\{ provider: 'google', token: [^,]+, nonce: gisRawNonce \}\)/.test(src), 'signInWithIdToken with raw nonce');
  ok(/sha256hex\(gisRawNonce\)/.test(src), 'hashed nonce to Google');
  ok(/signOut\(\{ scope: 'local' \}\)/.test(src), "signOut({ scope: 'local' })");
  ok(src.includes('<script src="https://accounts.google.com/gsi/client" async defer></script>'), 'GSI script');
  ok(src.includes('<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.3/dist/umd/supabase.js" integrity="sha384-BWcjm9OdFth9TbhCxZPdm+gAOUMAzQy9nmTs12ioXdCcbVnJaPMn+fMUoQCLt60R" crossorigin="anonymous"></script>'), 'supabase-js 2.117.3 UMD, pinned with its hash (the Cultivation app shares its stored sign-in with this page)');
});
check('the app is called "Manager Gusto Timesheets" (title, sign-in gate, header, print) and the no-view message is the agreed text', () => {
  ok(/<title>Manager Gusto Timesheets<\/title>/.test(src), 'title');
  ok(/<div class="login-logo">Manager Gusto Timesheets<\/div>/.test(markup), 'sign-in gate');
  ok(/<b class="brand-name"><span class="bn-long">Manager Gusto Timesheets<\/span><span class="bn-short">Timesheets<\/span><\/b>/.test(markup), 'header brand (and "Timesheets" on phones)');
  ok(/<h1>Manager Gusto Timesheets<\/h1>/.test(block('ts-app')), 'print heading');
  // the browser task still signs its Gusto notes "Changed through Wizard Trees Manager Timesheets for <email>" (its
  // noteFor), and the page reads those notes back (C.APP_EDIT_PREFIX): that line is Gusto's text, not the page's name
  ok(!/Manager Timesheets/.test(src.split(C.APP_EDIT_PREFIX).join('')), 'the old name "Manager Timesheets" is still in the file');
  eq(C.APP_EDIT_PREFIX, 'Changed through Wizard Trees Manager Timesheets for', "the browser task's own words");
  ok(markup.includes("Your account doesn't have a timesheet view yet. Ask Gianni to add you."), 'no-view message');
  ok(markup.includes('Demo data, not real timesheets'), 'demo banner');
});
check('saved views: reads ts_views, saves and deletes through the spec RPCs and argument names', () => {
  const app = block('ts-app');
  ok(/sb\.from\('ts_views'\)\.select\('\*'\)\.order\('sort'\)\.order\('label'\)/.test(app), "sb.from('ts_views').select('*').order('sort').order('label')");
  ok(/sb\.rpc\('ts_admin_save_view', \{ p_id: [^}]*p_label: [^}]*p_sort: [^}]*p_members: /.test(app), 'ts_admin_save_view args');
  ok(/sb\.rpc\('ts_admin_delete_view', \{ p_id: /.test(app), 'ts_admin_delete_view args');
});
check('saved views stay optional: a missing table or a failed read never shows an error or blocks the page; Everyone is for admins only', () => {
  const app = block('ts-app');
  const m = app.match(/async function loadViews\(\) \{[\s\S]*?\n  \}/);
  ok(m, 'no loadViews()');
  ok(!/loadErr|throw/.test(m[0]), 'loadViews must not set S.loadErr or throw');
  ok(/!S\.me\.is_admin && !\(S\.me\.views \|\| \[\]\)\.length/.test(m[0]), 'loadViews must skip a manager who has no views');
  ok(/function crewInfo\(\) \{ return C\.crewsFor\(viewer\(\), S\.views, S\.region\); \}/.test(app), 'the tabs come from crewsFor for the active region (Everyone only for admins; a preview gets the previewed sign-in\'s tabs)');
  ok(/function baseRows\(\) \{[^\n]*\n[^\n]*view: activeView\(\)/.test(app), 'the active view filters the base rows');
  ok(/function visibleCompanies\(\) \{ return C\.viewCompanyKeys\(allCompanies\(\), activeView\(\)\); \}/.test(app), 'company chips limited to the active view');
  ok(/function deptOptions\(base\) \{\s*return C\.departmentOptions\([^\n]*view: activeView\(\)/.test(app), 'department list limited to the active view');
  ok(/store\.get\('savedView'/.test(app) && /store\.set\('savedView'/.test(app), 'the chosen tab is remembered through the try/catch store');
});
check('decluttered layout: no freshness box, no KPI cards, the legend lives in the More menu', () => {
  ok(!/id="fresh"|class="fresh"|id="kpis"|class="kpi/.test(markup), 'old freshness box or KPI cards still in the markup');
  ok(/id="freshBtn"/.test(markup) && /id="freshPop"/.test(markup), 'header sync indicator and its popover');
  const more = markup.match(/<div class="pop" id="morePop"[\s\S]*?\n {6}<\/div>\n {4}<\/div>/);
  ok(more, 'no More popover');
  for (const want of ['data-act="fmt"', 'data-act="csv"', 'data-act="print"', 'data-act="key"', 'class="legend"']) ok(more[0].includes(want), 'More menu is missing ' + want);
  ok((markup.match(/class="legend"/g) || []).length === 1, 'the legend appears once, inside More');
  ok(/id="viewTabs"/.test(markup.match(/<header id="top">[\s\S]*?<\/header>/)[0]), 'the view tab strip sits in the header');
});
// one function's source from ts-app: a one-liner, or up to its closing brace at two-space indent
const appFn = name => {
  const m = block('ts-app').match(new RegExp('(?:async )?function ' + name + '\\([^)]*\\) \\{(?:[^\\n]*\\}\\n|[\\s\\S]*?\\n  \\})'));
  if (!m) throw new Error('no ' + name + '()');
  return m[0];
};
check('phones and narrow windows: a range dropdown replaces the preset buttons, and Flagged only + More wrap as one piece', () => {
  // 2026-11-16: a typable box (input + datalist), never a <select> (Gianni's rule: every dropdown is typable)
  ok(/<input type="text" class="pick" id="presetIn" list="presetList" data-pick="preset"[^>]*aria-label="Date range"[^>]*><span id="pselDates"><\/span><\/span><datalist id="presetList"><\/datalist>/.test(markup), 'no #presetIn box with its list');
  ok(/for \(const id of \['deptIn', 'presetIn'\]\)/.test(appFn('wire')) && /if \(kind === 'preset'\) return \{ items: C\.PRESETS\.map\(x => \(\{ label: x\.short \|\| x\.label, labels: \[x\.short \|\| x\.label, x\.label\], value: x\.id \}\)\), cur: S\.preset, set: v => choosePreset\(v\)/.test(appFn('pickerOf')), 'the box is not wired to choosePreset');
  ok(/case 'preset': choosePreset\(d\.preset\)/.test(block('ts-app')), 'the preset buttons do not share choosePreset');
  ok(/if \(document\.activeElement !== pin\) pin\.value = pr \? pr\.short \|\| pr\.label : '';/.test(appFn('renderControls')), 'renderControls does not keep the box in step');
  const tail = markup.match(/<div class="ctl-tail">([\s\S]*?)\n {6}<\/div>\n {4}<\/div>/);
  ok(tail && /id="flagChip"/.test(tail[1]) && /id="moreWrap"/.test(tail[1]), 'Flagged only and More are not grouped in .ctl-tail');
  ok(/@media \(max-width:919\.98px\),\(pointer:coarse\) and \(max-width:999px\),\(pointer:coarse\) and \(max-height:500px\)\{\s*#presets\{display:none\}\s*\.psel\{display:inline-flex\}/.test(src), 'dropdown breakpoint (also touch screens up to 999px wide or held sideways)');
  ok(/<label class="psel" id="pselWrap"><span class="psel-txt"><input type="text" class="pick" id="presetIn"/.test(markup), 'the face: the range\'s short name (a box to type in) over its dates');
  ok(/\.stats \.brk-sum\{display:none\}/.test(src), 'phones drop the break totals from the section lines');
});
check('no page-wide summary line (Gianni 2026-10-09: "this is clutter"); the section lines carry the totals', () => {
  ok(!/id="summary"/.test(src) && !/function renderSummary/.test(src), 'the summary line is back');
  ok(/function statLine/.test(src), 'section stat lines are gone too');
});
check('view tabs: short tooltip (head count), never the member list; the chosen tab is scrolled into sight sideways only', () => {
  const f = appFn('renderViewTabs');
  ok(!/describeViewMembers/.test(f), 'tab tooltips list every member');
  ok(/C\.viewHeadcount\(c, S\.people\)/.test(f), 'tab tooltip should be the head count');
  ok(!/scrollIntoView/.test(f) && /inn\.scrollLeft \+= /.test(f), 'must not scrollIntoView (that can jump the page); adjust scrollLeft');
  ok(/classList\.toggle\('fade-r'/.test(appFn('stripFade')) && /\.vstrip\.fade-r \.vstrip-in\{[^}]*mask-image/.test(src), 'no fade on the cut-off edge');
});
check('Export CSV names the active view in the file name', () => {
  eq(C.csvFilename('2026-09-26', '2026-10-09', 'trim-crew'), 'timesheets-trim-crew-2026-09-26-to-2026-10-09.csv');
  eq(C.csvFilename('2026-09-26', '2026-10-09', null), 'timesheets-2026-09-26-to-2026-10-09.csv', 'Everyone');
  eq(C.csvFilename('2026-09-26', '2026-10-09', '../Odd Name'), 'timesheets-odd-name-2026-09-26-to-2026-10-09.csv', 'only safe characters');
  ok(/a\.download = C\.csvFilename\(S\.from, S\.to, \[cur && cur\.id, /.test(appFn('exportCsv')), 'exportCsv does not pass the active view');
});
check('a search that only finds people outside the active view says so and offers Show everyone', () => {
  const f = appFn('renderContent');
  ok(/if \(cur && S\.q\) \{/.test(f), 'no outside-the-view check for a search');
  ok(/!C\.viewHas\(cur, /.test(f) && /outside\.length === hits\.length/.test(f), 'must only fire when every match is outside the view');
  ok(/' is not in ' \+ cur\.label/.test(f) && /data-act="crew" data-crew="">Show everyone</.test(f), 'message or Show everyone button missing');
});
check('view editor: a new view checks the server list before picking its id; errors stay on screen; a thrown call never leaves "Saving..."', () => {
  const f = appFn('saveViewEditor');
  const read = f.indexOf("sb.from('ts_views')"), uniq = f.indexOf('C.uniqueViewId('), dup = f.indexOf('Another view already has that name.');
  ok(read > 0 && /if \(ed\.isNew && !DEMO\) \{\s*const \{ data, error \} = await sb\.from\('ts_views'\)/.test(f), 'new views must re-read ts_views first');
  ok(read < uniq && read < dup, 'the id and the duplicate-name check must use the fresh list');
  ok(/\} catch \(e\) \{[\s\S]*?return fail\(/.test(f), 'saveViewEditor needs a catch that shows the error');
  ok(/try \{ \(\{ error \} = await sb\.rpc\('ts_admin_delete_view'/.test(appFn('deleteView')) && /catch \(e\) \{ error = e; \}/.test(appFn('deleteView')), 'deleteView must catch a thrown call');
  for (const [msg, field] of [['Give the view a name.', 'vLabel'], ['Order is a whole number, for example 10.', 'vSort'], ['Tick at least one person or department.', 'vFind']])
    ok(f.includes("fail('" + msg + "', '" + field + "')"), msg + ' should put the cursor in #' + field);
  ok(/<div class="form-foot">\$\{ed\.err \? h`<div class="inline-err" id="vErr" role="alert">/.test(appFn('viewEditorHtml')), 'the error must sit inside the pinned footer');
  ok(/\.form-foot\{[^}]*position:sticky;bottom:0/.test(src), 'the form footer is not pinned');
  ok(/\.overlay\{[^}]*padding:0 16px;border:solid transparent;border-width:40px 0;overflow:auto\}/.test(src), 'the overlay gap must be a border so the pinned footer has nothing under it');
});
check('every data-driven innerHTML goes through esc(): one sink, and it only takes h`` output', () => {
  const n = (src.match(/innerHTML/g) || []).length;
  ok(n === 1, 'innerHTML appears ' + n + ' times (want exactly 1, inside setHTML)');
  ok(/function setHTML\(el, html\) \{\s*if \(!\(html instanceof C\.SafeHTML\)\) throw [^\n]*\n\s*el\.innerHTML = html\.html;/.test(src), 'setHTML must refuse anything but SafeHTML');
  ok(!/insertAdjacentHTML|outerHTML|document\.write|createContextualFragment|DOMParser/.test(src), 'another HTML sink found');
  ok(!/new\s+[\w.]*SafeHTML\(/.test(outsideCore), 'SafeHTML is constructed outside ts-core (would bypass escaping)');
  ok(/function fragment\(v\)[\s\S]*?return esc\(v\);/.test(block('ts-core')), 'h`` must escape plain values with esc()');
});
check('no inline event handlers (markup or templates)', () => {
  const m = src.match(/<[a-z][^<>]*\son[a-z]+\s*=/i);
  ok(!m, 'inline handler: ' + (m && m[0].slice(0, 80)));
});
check('no real-looking ids or pay fields in the page (UUIDs, wages, rates)', () => {
  const u = src.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  ok(!u, 'UUID-shaped string in the page: ' + (u && u[0]));
  const p = src.match(/pay_rate|hourly_rate|\bwages?\b|compensation|gross_pay/i);
  ok(!p, 'pay field mentioned: ' + (p && p[0]));
});
check('localStorage only inside the try/catch store helper', () => {
  const lines = src.split('\n').filter(l => l.includes('localStorage'));
  ok(lines.length === 2 && lines.every(l => /try \{/.test(l)), lines.join('\n'));
});

// ---------------------------------------------------------------------------------------------
// 3. pay periods, weeks, presets
// ---------------------------------------------------------------------------------------------
check('pay period: 2026-10-08 is inside 2026-09-26..2026-10-09', () => eq(C.payPeriodFor('2026-10-08'), { from: '2026-09-26', to: '2026-10-09' }));
check('pay period edges (first day, last day, next day, the anchor itself, before the anchor)', () => {
  eq(C.payPeriodFor('2026-09-26'), { from: '2026-09-26', to: '2026-10-09' }, 'first day');
  eq(C.payPeriodFor('2026-10-09'), { from: '2026-09-26', to: '2026-10-09' }, 'last day');
  eq(C.payPeriodFor('2026-10-10'), { from: '2026-10-10', to: '2026-10-23' }, 'next day');
  eq(C.payPeriodFor('2025-04-11'), { from: '2025-03-29', to: '2025-04-11' }, 'anchor');
  eq(C.payPeriodFor('2025-04-12'), { from: '2025-04-12', to: '2025-04-25' }, 'after anchor');
  eq(C.payPeriodFor('2025-03-28'), { from: '2025-03-15', to: '2025-03-28' }, 'before anchor');
});
check('pay periods 2024-2027: always Sat..Fri, 14 days, contain the date, end = 2025-04-11 + 14k', () => {
  for (let d = '2024-01-01'; d <= '2027-12-31'; d = C.addDays(d, 1)) {
    const p = C.payPeriodFor(d);
    ok(C.dow(p.from) === 6 && C.dow(p.to) === 5, d + ' period not Sat..Fri: ' + J(p));
    ok(C.daysBetween(p.from, p.to) === 13 && p.from <= d && d <= p.to, d + ' bad period ' + J(p));
    ok(((C.daysBetween('2025-04-11', p.to) % 14) + 14) % 14 === 0, d + ' period end off the 14-day grid');
  }
});
check('workweek Sat..Fri: every day of 2026-10-03..09 maps to that week', () => {
  for (let d = '2026-10-03'; d <= '2026-10-09'; d = C.addDays(d, 1)) eq(C.weekFor(d), { from: '2026-10-03', to: '2026-10-09' }, d);
  eq(C.weekFor('2026-10-10'), { from: '2026-10-10', to: '2026-10-16' });
  eq(C.weekStart('2026-10-08', 0), '2026-10-04', 'Sunday start');
  eq(C.weekStart('2026-10-08', 1), '2026-10-05', 'Monday start');
});
check('presets on 2026-10-08 (Thu)', () => {
  eq(C.presetRange('period', '2026-10-08'), { from: '2026-09-26', to: '2026-10-09' }, 'this pay period');
  eq(C.presetRange('lastperiod', '2026-10-08'), { from: '2026-09-12', to: '2026-09-25' }, 'last pay period');
  eq(C.presetRange('week', '2026-10-08'), { from: '2026-10-03', to: '2026-10-09' }, 'this week');
  eq(C.presetRange('lastweek', '2026-10-08'), { from: '2026-09-26', to: '2026-10-02' }, 'last week');
  eq(C.presetRange('custom', '2026-10-08'), null, 'custom has no range');
  eq(C.PRESETS.map(p => p.label), ['This pay period', 'Last pay period', 'This week', 'Last week', 'Custom'], 'labels');
});
check('presets on the first day of a period (Sat 2026-09-26) and across a year end', () => {
  eq(C.presetRange('period', '2026-09-26'), { from: '2026-09-26', to: '2026-10-09' });
  eq(C.presetRange('lastperiod', '2026-09-26'), { from: '2026-09-12', to: '2026-09-25' });
  eq(C.presetRange('week', '2026-09-26'), { from: '2026-09-26', to: '2026-10-02' });
  eq(C.presetRange('lastweek', '2026-09-26'), { from: '2026-09-19', to: '2026-09-25' });
  eq(C.presetRange('lastweek', '2027-01-01'), { from: '2026-12-19', to: '2026-12-25' });
});
check('calendar math ignores daylight saving', () => {
  eq(C.addDays('2026-03-07', 1), '2026-03-08'); eq(C.addDays('2026-03-08', 1), '2026-03-09');
  eq(C.addDays('2026-11-01', 1), '2026-11-02'); eq(C.daysBetween('2026-03-01', '2026-03-31'), 30);
  eq(C.eachDate('2026-10-30', '2026-11-03'), ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03']);
});
check('custom range clamps to 93 days and swaps a backwards range', () => {
  eq(C.clampRange('2026-01-01', '2026-09-20', 93), { from: '2026-06-20', to: '2026-09-20', clamped: true });
  eq(C.clampRange('2026-10-09', '2026-09-26', 93), { from: '2026-09-26', to: '2026-10-09', clamped: false });
  ok(C.isIsoDate('2026-02-28') && !C.isIsoDate('2026-02-30') && !C.isIsoDate('10/08/26'), 'isIsoDate');
});
check('date labels', () => {
  eq(C.fmtDay('2026-10-06'), 'Tue, Oct 6'); eq(C.fmtDay('2026-10-05'), 'Mon, Oct 5');
  eq(C.fmtRange('2026-09-26', '2026-10-09'), 'Sep 26 - Oct 9, 2026');
  eq(C.fmtRange('2025-12-27', '2026-01-09'), 'Dec 27, 2025 - Jan 9, 2026');
  eq(C.fmtRange('2026-10-06', '2026-10-06'), 'Oct 6, 2026');
});

// ---------------------------------------------------------------------------------------------
// 4. clock times are Los Angeles, whatever the machine says
// ---------------------------------------------------------------------------------------------
check('times render in America/Los_Angeles (PDT and PST), never the machine zone', () => {
  eq(C.fmtTime('2026-10-06T10:32:00-07:00'), '10:32 AM');
  eq(C.fmtTime('2026-10-06T17:32:00Z'), '10:32 AM', 'UTC input');
  eq(C.fmtTime('2026-12-01T18:05:00Z'), '10:05 AM', 'winter, PST');
  eq(C.fmtTime('2026-10-06T00:05:00-07:00'), '12:05 AM');
  eq(C.fmtTime('2026-10-06T12:00:00-07:00'), '12:00 PM');
  eq(C.fmtClock('2026-10-06T13:04:00-07:00'), '1:04');
  eq(C.fmtTime(null), ''); eq(C.fmtTime('not a date'), '');
});
check('LA calendar date and "today" roll over at LA midnight', () => {
  eq(C.laDate('2026-10-07T06:30:00Z'), '2026-10-06', '11:30 PM PDT is still the 6th');
  eq(C.todayLA(new Date('2026-10-08T05:00:00Z')), '2026-10-07');
  eq(C.todayLA(new Date('2026-10-08T08:00:00Z')), '2026-10-08');
});
check('laIso builds wall-clock LA timestamps with the right offset', () => {
  eq(C.laIso('2026-10-06', 632), '2026-10-06T10:32:00-07:00');
  eq(C.laIso('2026-12-01', 605), '2026-12-01T10:05:00-08:00');
  eq(C.laIso('2026-10-06', 1439 + 59 / 60), '2026-10-06T23:59:59-07:00');
  eq(C.fmtTime(C.laIso('2026-03-09', 7 * 60)), '7:00 AM', 'day after spring forward');
});

// ---------------------------------------------------------------------------------------------
// 5. hours formatting, both modes
// ---------------------------------------------------------------------------------------------
check('hours: decimal and h:mm', () => {
  eq(C.fmtHours(512, 'dec'), '8.53'); eq(C.fmtHours(512, 'hm'), '8:32');
  eq(C.fmtHours(0, 'dec'), '0.00'); eq(C.fmtHours(0, 'hm'), '0:00');
  eq(C.fmtHours(5, 'hm'), '0:05'); eq(C.fmtHours(600, 'dec'), '10.00'); eq(C.fmtHours(1, 'dec'), '0.02');
  eq(C.fmtHours(123456, 'dec'), '2,057.60'); eq(C.fmtHours(123456, 'hm'), '2,057:36');
  eq(C.fmtHours(-30, 'dec'), '-0.50'); eq(C.fmtHours(null, 'dec'), ''); eq(C.fmtHours(undefined, 'hm'), '');
  eq(C.fmtHours(512), '8.53', 'decimal is the default');
});
check('hours: 0..5000 minutes round-trip in both modes', () => {
  for (let m = 0; m <= 5000; m++) {
    const d = C.fmtHours(m, 'dec').replace(/,/g, ''), hm = C.fmtHours(m, 'hm').replace(/,/g, '').split(':');
    ok(Math.abs(+d - m / 60) <= 0.005 + 1e-9, m + ' dec ' + d);
    ok(+hm[0] * 60 + +hm[1] === m && hm[1].length === 2, m + ' hm ' + hm.join(':'));
  }
  eq(C.hoursPlain(512), '8.53'); eq(C.hoursPlain(123456), '2057.60'); eq(C.hoursPlain(null), '');
  eq(C.fmtMins(10), '10m'); eq(C.fmtMins(105), '1h 45m'); eq(C.fmtMins(60), '1h');
});

// ---------------------------------------------------------------------------------------------
// 6. grouping, totals, filtering (synthetic rows)
// ---------------------------------------------------------------------------------------------
const W = (code, sev) => ({ code, sev: sev || 'warn', msg: 'm ' + code });
function row(o) {
  return C.normRow(Object.assign({
    id: o.company + ':' + o.uuid + ':' + o.date, region: 'CA', employee_uuid: o.uuid, employee_name: o.name,
    department: o.dept, job_title: o.job || 'Tester', work_date: o.date,
    first_in: o.date + 'T14:02:00Z', last_out: o.date + 'T22:30:00Z',
    shifts: [], span_min: 0, worked_min: o.worked ?? 480, paid_break_min: o.paid ?? 20, unpaid_break_min: o.unpaid ?? 30,
    reg_min: o.reg == null ? 480 : o.reg, ot_min: o.ot || 0, dt_min: o.dt || 0, ot_src: o.ot_src || 'gusto',
    label_src: o.label_src || 'gusto', flags: o.flags || [], open: !!o.open, hours_only: !!o.hours_only,
  }, o.extra || {}, { company: o.company }));
}
const ROWS = [
  row({ company: 'imperial', uuid: 'u5', name: 'Test Echo', dept: '', date: '2026-10-05' }),
  row({ company: 'filifera', uuid: 'u1', name: 'Test Alpha', dept: 'Trim', date: '2026-10-05', worked: 500, ot: 20, reg: 480, ot_src: 'est' }),
  row({ company: 'filifera', uuid: 'u1', name: 'Test Alpha', dept: 'Trim', date: '2026-10-06' }),
  row({ company: 'filifera', uuid: 'u2', name: 'test kilo', dept: 'Trim', date: '2026-10-06', flags: [W('type_unsure', 'info')] }),
  row({ company: 'filifera', uuid: 'u3', name: 'Test Charlie', dept: 'Distro/Trim', date: '2026-10-06', worked: 700, ot: 220, dt: 0 }),
  row({ company: 'slane', uuid: 'u4', name: 'Test Delta', dept: 'Harvest', date: '2026-10-06', flags: [W('no_meal'), W('few_rest')] }),
  row({ company: 'wafgus', uuid: 'u6', name: 'José Testa', dept: 'Operations', date: '2026-10-06', open: true, worked: 0, reg: null }),
  row({ company: 'filifera', uuid: 'u7', name: 'Test Golf', dept: 'Trim', date: '2026-10-05' }),
  row({ company: 'filifera', uuid: 'u7', name: 'Test Golf', dept: 'Packaging', date: '2026-10-07', flags: [W('late_meal')] }),
];
check('By Day: dates newest first, Company > Department > employee name', () => {
  const g = C.groupByDay(ROWS);
  eq(g.map(d => d.date), ['2026-10-07', '2026-10-06', '2026-10-05']);
  const d6 = g[1];
  eq(d6.companies.map(c => c.company), ['filifera', 'slane', 'wafgus'], 'company order');
  eq(d6.companies[0].departments.map(d => d.department), ['Distro/Trim', 'Trim'], 'departments A-Z');
  eq(d6.companies[0].departments[1].rows.map(r => r.employee_name), ['Test Alpha', 'test kilo'], 'names, case-insensitive');
  const d5 = g[2];
  eq(d5.companies.map(c => c.company), ['filifera', 'imperial']);
  eq(d5.companies[1].departments[0].department, 'No department', 'blank department becomes No department');
});
check('By Employee: Company > Department > Employee, days oldest first, a mover sits under their latest department once', () => {
  const g = C.groupByEmployee(ROWS);
  eq(g.map(c => c.company), ['filifera', 'slane', 'wafgus', 'imperial']);
  const fil = g[0];
  eq(fil.departments.map(d => d.department), ['Distro/Trim', 'Packaging', 'Trim']);
  eq(fil.departments.map(d => d.employees.map(e => e.name)), [['Test Charlie'], ['Test Golf'], ['Test Alpha', 'test kilo']]);
  eq(fil.departments[1].employees[0].rows.map(r => r.work_date), ['2026-10-05', '2026-10-07']);
  eq(fil.departments[2].employees[0].rows.map(r => r.work_date), ['2026-10-05', '2026-10-06']);
  eq(fil.departments[2].totals.rows, 3, 'department totals cover its employees\' rows');
});
check('totals: sums, distinct people, warn vs info flags, open shifts, estimated OT', () => {
  const t = C.totals(ROWS);
  eq(t.rows, 9); eq(t.people, 7);
  eq(t.worked_min, 480 * 6 + 500 + 700 + 0); eq(t.ot_min, 240); eq(t.dt_min, 0);
  eq(t.paid_break_min, 180); eq(t.unpaid_break_min, 270);
  eq(t.warn, 3); eq(t.info, 1); eq(t.flagged, 2); eq(t.open, 1); eq(t.ot_est, true);
  eq(C.totals([]).people, 0);
});
check('totals reconcile on two dimensions (by day and by company) to the grand total', () => {
  const t = C.totals(ROWS);
  const byDay = C.groupByDay(ROWS), byEmp = C.groupByEmployee(ROWS);
  for (const k of ['worked_min', 'paid_break_min', 'unpaid_break_min', 'ot_min', 'warn', 'rows']) {
    eq(byDay.reduce((a, d) => a + d.totals[k], 0), t[k], 'by day ' + k);
    eq(byEmp.reduce((a, c) => a + c.totals[k], 0), t[k], 'by company ' + k);
    eq(byDay.flatMap(d => d.companies).reduce((a, c) => a + c.departments.reduce((b, x) => b + x.totals[k], 0), 0), t[k], 'day departments ' + k);
  }
});
check('filter: company, department, search (case and accents), flagged only, dates', () => {
  const names = rs => rs.map(r => r.employee_name + '@' + r.work_date);
  eq(names(C.filterRows(ROWS, { companies: ['slane'] })), ['Test Delta@2026-10-06']);
  eq(C.filterRows(ROWS, { companies: ['slane', 'wafgus'] }).length, 2);
  eq(C.filterRows(ROWS, { companies: [] }).length, ROWS.length, 'empty selection = all');
  eq(C.filterRows(ROWS, { department: 'Trim' }).length, 4);
  eq(C.filterRows(ROWS, { department: 'No department' }).map(r => r.employee_name), ['Test Echo']);
  eq(names(C.filterRows(ROWS, { search: 'ALPHA' })), ['Test Alpha@2026-10-05', 'Test Alpha@2026-10-06']);
  eq(C.filterRows(ROWS, { search: 'jose' }).map(r => r.employee_name), ['José Testa'], 'accent-insensitive');
  eq(C.filterRows(ROWS, { search: 'test  gol' }).length, 2, 'every word must match');
  eq(C.filterRows(ROWS, { search: 'Tester' }).length, 0, 'search is by name, not job');
  eq(names(C.filterRows(ROWS, { flaggedOnly: true })).sort(), ['Test Delta@2026-10-06', 'Test Golf@2026-10-07'], 'info-only flags do not count');
  eq(C.filterRows(ROWS, { from: '2026-10-06', to: '2026-10-06' }).length, 5);
  eq(C.filterRows(ROWS, { companies: ['filifera'], department: 'Trim', search: 'golf' }).length, 1, 'filters combine');
});
await acheck('both names find the same visible time by company and employee ID without changing grouping or CSV', async () => {
  const raw = ROWS.filter(r => r.employee_name === 'Test Alpha'), sameName = { ...raw[0], employee_uuid: 'other' }, otherCo = { ...raw[0], company: 'slane' };
  const label = 'Test Alpha (Tést Alternate)', S = { q: 'test alternate' };
  const tables = { ts_companies: [], ts_people: [raw[0]], timesheet_display_names: [{ ...raw[0], display_name: '  ' + label + '  ' }] };
  const sb = { from: key => ({ select() { return this; }, order() { return this; }, not() { return this; },
    range: () => tables[key] ? { data: tables[key] } : { error: new Error('unavailable') } }) };
  const api = new Function('C', 'S', 'sb', 'workNow', ['fetchAll', 'loadMeta', 'shownRows'].map(appFn).join('\n')
    + '\nreturn {loadMeta, shownRows};')(C, S, sb, () => 'all');
  await api.loadMeta();
  const all = [...raw, sameName, otherCo], before = C.buildCsv(raw);
  eq(api.shownRows(all), raw, 'same name or same UUID elsewhere gets no label');
  eq(api.shownRows(all, { viewer: { active: true, grants: [] } }), [], 'labels give no access');
  const emp = C.flatByPerson(api.shownRows(all));
  eq([emp.length, emp[0].name, C.listedName(emp[0], S.displayNames), C.listedName(raw[0], S.displayNames)],
    [1, 'Test Alpha', label, label], 'one person under the original name, label on the day and employee');
  eq(C.listedName(C.flatByPerson([...raw, otherCo])[0], S.displayNames), 'Test Alpha', 'no relabeling a mixed group');
  eq(C.buildCsv(api.shownRows(all)), before, 'CSV keeps original Gusto names');
  for (const fn of ['empCard', 'personCard', 'dayCard', 'dayRowOf']) ok(appFn(fn).includes('C.listedName('), fn);
  S.q = 'test alpha';
  eq(api.shownRows(raw), raw, 'primary name');
  delete tables.timesheet_display_names;
  await api.loadMeta();
  eq([S.displayNames.size, C.listedName(raw[0], S.displayNames), api.shownRows(raw)], [0, 'Test Alpha', raw], 'failed read clears old labels');
});
check('viewer filter mirrors ts_can_view (admin, inactive, company/department wildcards)', () => {
  const v = g => ({ email: 'x@wizardtrees.com', active: true, is_admin: false, grants: g });
  eq(C.filterRows(ROWS, { viewer: v([{ company: 'filifera', department: 'Trim' }]) }).length, 4);
  eq(C.filterRows(ROWS, { viewer: v([{ company: '*', department: 'Trim' }]) }).length, 4);
  eq(C.filterRows(ROWS, { viewer: v([{ company: 'filifera', department: '*' }]) }).length, 6);
  eq(C.filterRows(ROWS, { viewer: v([{ company: '*', department: '*' }]) }).length, ROWS.length);
  eq(C.filterRows(ROWS, { viewer: v([]) }).length, 0, 'no grants sees nothing');
  eq(C.filterRows(ROWS, { viewer: { active: true, is_admin: true, grants: [] } }).length, ROWS.length, 'admin sees all');
  eq(C.filterRows(ROWS, { viewer: { active: false, is_admin: true, grants: [] } }).length, 0, 'inactive admin sees nothing');
  eq(C.filterRows(ROWS, { viewer: Object.assign(v([{ company: '*', department: '*' }]), { active: false }) }).length, 0, 'inactive manager sees nothing');
});
// saved views: a row is in a view when a member has its company and its person (uuid) or its department
const V = (...members) => C.normView({ id: 'v', label: 'V', sort: 0, members });
check('view filter: member by person (uuid), even after the person moved department', () => {
  const v = V({ company: 'filifera', employee_uuid: 'u7' });
  eq(C.filterRows(ROWS, { view: v }).map(r => r.employee_name + '@' + r.work_date + '/' + r.department),
    ['Test Golf@2026-10-05/Trim', 'Test Golf@2026-10-07/Packaging']);
  ok(C.viewHas(v, 'filifera', 'u7', 'Anything') && !C.viewHas(v, 'filifera', 'u1', 'Trim'), 'viewHas');
});
check('view filter: member by whole department, only that department on that day', () => {
  const v = V({ company: 'filifera', department: 'Trim' });
  eq(C.filterRows(ROWS, { view: v }).map(r => r.employee_uuid + '@' + r.work_date).sort(),
    ['u1@2026-10-05', 'u1@2026-10-06', 'u2@2026-10-06', 'u7@2026-10-05'], 'Golf is in only on the day he was in Trim');
  eq(C.filterRows(ROWS, { view: V({ company: 'imperial', department: 'No department' }) }).map(r => r.employee_name), ['Test Echo'], 'a blank department is "No department"');
});
check('view filter: company must match too (same uuid or same department at another company is not in)', () => {
  eq(C.filterRows(ROWS, { view: V({ company: 'slane', employee_uuid: 'u1' }) }).length, 0, 'uuid at the wrong company');
  eq(C.filterRows(ROWS, { view: V({ company: 'imperial', department: 'Trim' }) }).length, 0, 'department at the wrong company');
  ok(!C.viewHas(V(), 'filifera', 'u1', 'Trim'), 'an empty view has nobody');
  eq(C.filterRows(ROWS, { view: null }).length, ROWS.length, 'no view = everyone');
});
check('view filter runs before the other filters, and they still apply inside it', () => {
  const v = V({ company: 'filifera', department: 'Trim' }, { company: 'slane', employee_uuid: 'u4' });
  eq(C.filterRows(ROWS, { view: v }).length, 5);
  eq(C.filterRows(ROWS, { view: v, companies: ['slane'] }).map(r => r.employee_name), ['Test Delta']);
  eq(C.filterRows(ROWS, { view: v, flaggedOnly: true }).map(r => r.employee_name), ['Test Delta'], 'flagged only inside the view');
  eq(C.filterRows(ROWS, { view: v, search: 'kilo' }).map(r => r.employee_uuid), ['u2']);
  eq(C.filterRows(ROWS, { view: v, department: 'Packaging' }).length, 0, 'Golf in Packaging is outside this view');
});
check('inside a view, company chips and the department list only offer what the view contains', () => {
  const all = ['filifera', 'slane', 'wafgus', 'imperial'];
  const v = V({ company: 'filifera', department: 'Trim' }, { company: 'wafgus', employee_uuid: 'u6' });
  eq(C.viewCompanyKeys(all, v), ['filifera', 'wafgus']);
  eq(C.viewCompanyKeys(all, null), all, 'no view: every company');
  eq(C.viewCompanyKeys(['filifera'], v), ['filifera'], 'never adds a company the viewer cannot see');
  const ppl = [
    { company: 'filifera', employee_uuid: 'u1', department: 'Trim', active: true },
    { company: 'filifera', employee_uuid: 'u3', department: 'Distro/Trim', active: true },
    { company: 'filifera', employee_uuid: 'u8', department: 'Trim', active: false },
    { company: 'wafgus', employee_uuid: 'u6', department: 'Operations', active: true },
    { company: 'wafgus', employee_uuid: 'u9', department: 'Sales', active: true },
    { company: 'slane', employee_uuid: 'u4', department: 'Harvest', active: true },
  ];
  eq(C.departmentOptions(ppl, [], { view: v }), ['Operations', 'Trim']);
  eq(C.departmentOptions(ppl, [], {}), ['Distro/Trim', 'Harvest', 'Operations', 'Sales', 'Trim'], 'no view');
  eq(C.departmentOptions(ppl, [], { view: v, selected: ['wafgus'] }), ['Operations'], 'and the selected companies');
  eq(C.departmentOptions(ppl, [], { view: v, companies: ['filifera'] }), ['Trim'], 'and the visible companies');
  eq(C.departmentOptions(ppl, [], { view: v, viewer: { active: true, is_admin: false, grants: [{ company: 'wafgus', department: '*' }] } }), ['Operations'], 'and the viewer');
  const golfPackaging = ROWS.find(r => r.employee_uuid === 'u7' && r.department === 'Packaging');
  eq(C.departmentOptions([], [golfPackaging], { view: V({ company: 'filifera', employee_uuid: 'u7' }) }), ['Packaging'], 'a department on a loaded day in the view');
  eq(C.departmentOptions([], [golfPackaging], { view: v }), [], 'a loaded day outside the view adds nothing');
});
check('view members: invalid ones dropped, duplicates merged, a person already covered by their whole department dropped', () => {
  eq(C.normalizeMembers([
    { company: 'slane', employee_uuid: 'u4' }, { company: 'filifera', department: 'Trim' }, { company: 'slane', employee_uuid: 'u4' },
    { company: 'filifera', employee_uuid: 'u1', department: 'Trim' },   // both keys
    { company: 'filifera' }, { employee_uuid: 'u2' }, { company: ' ', department: 'Trim' }, { company: 'filifera', department: '  ' },
    null, 'x', { company: 'filifera', employee_uuid: 'u2' },
  ]), [{ company: 'filifera', department: 'Trim' }, { company: 'filifera', employee_uuid: 'u2' }, { company: 'slane', employee_uuid: 'u4' }]);
  const ppl = [{ company: 'filifera', employee_uuid: 'u2', department: 'Trim', active: true }, { company: 'filifera', employee_uuid: 'u3', department: 'Distro/Trim', active: true }];
  eq(C.normalizeMembers([{ company: 'filifera', department: 'Trim' }, { company: 'filifera', employee_uuid: 'u2' }, { company: 'filifera', employee_uuid: 'u3' }], ppl),
    [{ company: 'filifera', department: 'Trim' }, { company: 'filifera', employee_uuid: 'u3' }], 'u2 is inside Trim already');
  eq(C.normalizeMembers('nope'), []);
  for (const m of [{ company: 'slane', employee_uuid: 'a\nb' }, { company: 'filifera', department: 'Distro/Trim' }]) eq(C.memberFromKey(C.memberKey(m)), m, 'key round trip');
});
check('view members: a department the server refuses ("*", "@uuid:...", ts_views_reserved) is never a whole-department member; the editor offers its people one by one', () => {
  eq(C.normalizeMembers([{ company: 'filifera', department: '*' }, { company: 'filifera', department: '@uuid:u7' }, { company: 'filifera', department: ' @uuid:x' },
    { company: 'filifera', department: 'Trim' }, { company: 'filifera', employee_uuid: 'u7' }]),
    [{ company: 'filifera', department: 'Trim' }, { company: 'filifera', employee_uuid: 'u7' }]);
  ok(C.RESERVED_DEPT('*') && C.RESERVED_DEPT('@uuid:abc') && !C.RESERVED_DEPT('Trim') && !C.RESERVED_DEPT('@ Trim'), 'RESERVED_DEPT');
  const ve = block('ts-app').match(/function viewEditorHtml\(ed\) \{[\s\S]*?\n  \}/)[0];
  ok(/const reserved = C\.RESERVED_DEPT\(String\(dp\.department\)\.trim\(\)\);/.test(ve) && /reserved \? h`<div class="ck strong">\$\{dp\.department\} <span class="faint">pick people one by one<\/span><\/div>`/.test(ve),
    'the view editor must not offer a whole-department box for a reserved name');
  ok(/ts_views_reserved/.test(block('ts-core')), 'the comment names the trigger it mirrors');
});
check('views load sorted by order then name, with safe defaults', () => {
  const vs = C.normViews([{ id: 'b', label: 'beta', sort: 5, members: [] }, { id: 'a', label: 'Alpha', sort: 5 }, { id: 'z', label: '', sort: '1' },
    { id: 'n', label: 'No sort', sort: 'x', members: [{ company: 'slane', department: 'Harvest' }, { company: 'slane' }] }, null, { label: 'no id' }]);
  eq(vs.map(v => [v.id, v.label, v.sort]), [['n', 'No sort', 0], ['z', 'z', 1], ['a', 'Alpha', 5], ['b', 'beta', 5]]);
  eq(vs[0].members, [{ company: 'slane', department: 'Harvest' }], 'bad members dropped on load');
});
check('a new view id is the label as a slug, unique, and fits the ts_views id rule', () => {
  eq(C.slugify('Trim / Night Crew'), 'trim-night-crew');
  eq(C.slugify('  Équipe Été!  '), 'equipe-ete');
  eq(C.slugify('!!!'), 'view');
  eq(C.slugify('A'.repeat(70)), 'a'.repeat(40));
  eq(C.uniqueViewId('Trim Crew', ['trim-crew']), 'trim-crew-2');
  eq(C.uniqueViewId('Trim Crew', ['trim-crew', 'trim-crew-2']), 'trim-crew-3');
  eq(C.uniqueViewId('Grow', []), 'grow');
  const long = C.uniqueViewId('word '.repeat(20), [C.slugify('word '.repeat(20))]);
  ok(long.length <= 40 && long.endsWith('-2') && !long.includes('--'), long);
  for (const s of ['Trim / Night Crew', '!!!', 'A'.repeat(70), '-x-', '9 to 5', long]) ok(C.VIEW_ID_RE.test(C.slugify(s)) && C.VIEW_ID_RE.test(long), s);
});
check('view summaries: plain-words member list, headcount of active people, picker groups', () => {
  const ppl = [
    { company: 'filifera', employee_uuid: 'p1', name: 'Test Alpha', department: 'Trim', active: true },
    { company: 'filifera', employee_uuid: 'p2', name: 'Test Bravo', department: 'Trim', active: true },
    { company: 'filifera', employee_uuid: 'p3', name: 'Test Old', department: 'Trim', active: false },
    { company: 'wafgus', employee_uuid: 'p4', name: 'Test Delta', department: '', active: true },
  ];
  const v = V({ company: 'filifera', department: 'Trim' }, { company: 'wafgus', employee_uuid: 'p4' }, { company: 'wafgus', employee_uuid: 'gone' });
  eq(C.describeViewMembers(v, ppl), 'Filifera: all of Trim · Waf & Gus: someone no longer in Gusto, Test Delta');
  eq(C.describeViewMembers(V(), ppl), 'Nobody yet');
  eq(C.viewHeadcount(v, ppl), 3, 'two active in Trim plus one picked');
  eq(C.viewMemberCounts(v), { people: 2, departments: 1 });
  const pk = C.viewPicker(ppl, 'filifera', [{ company: 'filifera', department: 'Gone Dept' }, { company: 'filifera', employee_uuid: 'p3' }]);
  eq(pk.depts.map(d => [d.department, d.idle, d.people.map(p => p.name)]), [['Gone Dept', true, []], ['Trim', false, ['Test Alpha', 'Test Bravo']]]);
  eq(pk.extras.map(p => p.name), ['Test Old'], 'a picked person who is not active now stays listed');
  eq(C.viewPicker(ppl, 'wafgus', []).depts.map(d => d.department), ['No department']);
});
check('company chips: what the viewer can see, intersected with companies and people that exist', () => {
  const cos = [{ key: 'filifera', region: 'CA' }, { key: 'slane', region: 'CA' }, { key: 'wafgus', region: 'CA' }, { key: 'imperial', region: 'CA' }];
  const ppl = [{ company: 'filifera', department: 'Trim', active: true }, { company: 'imperial', department: 'Trim', active: false },
    { company: 'slane', department: 'Harvest', active: true }];
  const mgr = g => ({ active: true, is_admin: false, grants: g });
  eq(C.visibleCompanyKeys({ active: true, is_admin: true }, cos, [], 'CA', ppl), ['filifera', 'slane', 'wafgus', 'imperial'], 'admin: every company');
  eq(C.visibleCompanyKeys({ active: true, is_admin: true }, cos.slice(0, 2), [], 'CA', ppl), ['filifera', 'slane'], 'admin: only companies that exist');
  eq(C.visibleCompanyKeys(mgr([{ company: 'slane', department: '*' }]), cos, [], 'CA', ppl), ['slane']);
  eq(C.visibleCompanyKeys(mgr([{ company: 'wafgus', department: 'Operations' }]), cos, [], 'CA', []), ['wafgus'], 'a named company shows before anyone syncs');
  eq(C.visibleCompanyKeys(mgr([{ company: 'nowhere', department: '*' }]), cos, [], 'CA', ppl), [], 'a company that does not exist');
  eq(C.visibleCompanyKeys(mgr([{ company: '*', department: 'Trim' }]), cos, [], 'CA', ppl), ['filifera'], 'any company, one department: where an active person has it');
  eq(C.visibleCompanyKeys(mgr([{ company: '*', department: 'Trim' }]), cos, [ROWS[1]].map(r => Object.assign({}, r, { company: 'wafgus' })), 'CA', ppl),
    ['filifera', 'wafgus'], 'plus companies rows came back for');
  eq(C.visibleCompanyKeys(mgr([{ company: '*', department: '*' }]), cos, [], 'CA', []), ['filifera', 'slane', 'wafgus', 'imperial'], 'All CA');
  eq(C.visibleCompanyKeys(mgr([]), cos, [], 'CA', ppl), [], 'no grants');
  eq(C.visibleCompanyKeys({ active: false, is_admin: true }, cos, [], 'CA', ppl), []);
});
check('admin department pickers: departments of active people only, saved grants kept and marked', () => {
  const ppl = [
    { company: 'filifera', department: 'Trim', active: true }, { company: 'filifera', department: 'Packaging', active: true },
    { company: 'filifera', department: 'Old Crew', active: false }, { company: 'filifera', department: '', active: true },
    { company: 'filifera', department: 'Office', active: true },   // salaried people count like anyone else
    { company: 'slane', department: 'Harvest', active: true },
  ];
  eq(C.pickerDepartments(ppl, 'filifera', []), { depts: ['Office', 'Packaging', 'Trim', 'No department'], idle: [] }, 'inactive department left out');
  eq(C.pickerDepartments(ppl, 'filifera', [{ company: 'filifera', department: 'Old Crew' }, { company: 'filifera', department: '*' }, { company: 'slane', department: 'Gone' }]),
    { depts: ['Office', 'Old Crew', 'Packaging', 'Trim', 'No department'], idle: ['Old Crew'] }, 'a saved grant stays, marked idle');
  eq(C.pickerDepartments(ppl, 'imperial', []), { depts: [], idle: [] }, 'nobody synced yet');
});
check('grants: plain-words summary and normalisation', () => {
  eq(C.describeGrants([{ company: 'slane', department: '*' }, { company: 'filifera', department: 'Trim' }, { company: 'filifera', department: 'Distro/Trim' }]),
    'Filifera: Distro/Trim, Trim · Slane: all departments');
  eq(C.describeGrants([{ company: '*', department: '*' }, { company: 'slane', department: 'Harvest' }]), 'All CA');
  eq(C.describeGrants([]), 'Nothing yet');
  eq(C.describeGrants([{ company: '*', department: 'Trim' }]), 'Any company: Trim');
  eq(C.normalizeGrants([{ company: 'slane', department: 'Harvest' }, { company: 'slane', department: '*' }, { company: 'filifera', department: 'Trim' }, { company: 'filifera', department: 'Trim' }, { company: ' ', department: 'x' }]),
    [{ company: 'filifera', department: 'Trim' }, { company: 'slane', department: '*' }]);
  eq(C.grantFromKey(C.grantKey('filifera', 'Distro/Trim')), { company: 'filifera', department: 'Distro/Trim' });
});

// ---------------------------------------------------------------------------------------------
// 6b. a saved view reads flat (Gianni 2026-10-09: a crew view needs no company or department, it has to
//     be easy to skim). Everyone keeps Company > Department.
// ---------------------------------------------------------------------------------------------
const FLAT = [
  row({ company: 'wafgus', uuid: 'w1', name: 'Test Zulu', dept: 'Sales', date: '2026-10-06' }),
  row({ company: 'slane', uuid: 's1', name: 'Test  ALPHA', dept: 'Harvest', date: '2026-10-06', job: 'Harvest Tech' }),   // the same person at a second company, same day
  row({ company: 'filifera', uuid: 'f1', name: 'test alpha', dept: 'Trim', date: '2026-10-06', job: 'Trimmer' }),
  row({ company: 'slane', uuid: 's1', name: 'Test Alpha', dept: 'Harvest', date: '2026-10-07', job: 'Harvest Tech', flags: [W('no_meal')] }),
  row({ company: 'filifera', uuid: 'f1', name: 'Test Alpha', dept: 'Trim', date: '2026-10-05', job: 'Trimmer', worked: 300 }),
  row({ company: 'imperial', uuid: 'i1', name: 'Émile Test', dept: '', date: '2026-10-06' }),
  row({ company: 'filifera', uuid: 'f2', name: 'Test Mike', dept: 'Packaging', date: '2026-10-07' }),
  row({ company: 'wafgus', uuid: 'w2', name: 'test oscar', dept: 'Sales', date: '2026-10-07' }),
];
const at = r => r.company + ':' + r.employee_uuid + '@' + r.work_date;
check('flat By Day: newest date first, one A-Z list per day across companies and departments, no group levels', () => {
  const g = C.flatByDay(FLAT);
  eq(g.map(d => d.date), ['2026-10-07', '2026-10-06', '2026-10-05']);
  ok(g.every(d => Array.isArray(d.rows) && !('companies' in d) && !('departments' in d)), 'a flat day must not carry company or department groups');
  eq(g[1].rows.map(at), ['imperial:i1@2026-10-06', 'filifera:f1@2026-10-06', 'slane:s1@2026-10-06', 'wafgus:w1@2026-10-06'],
    'A-Z ignoring case and accents (Emile, alpha, Zulu); one person at two companies sits together, in company order');
  eq(g[0].rows.map(r => r.employee_name), ['Test Alpha', 'Test Mike', 'test oscar'], 'A-Z ignoring case');
  eq([g[1].totals.rows, g[1].totals.people], [4, 3], 'the person clocked at two companies counts once');
  eq(g.reduce((a, d) => a + d.totals.worked_min, 0), C.totals(FLAT).worked_min, 'day totals add up to the grand total');
  eq(g.reduce((a, d) => a + d.rows.length, 0), FLAT.length, 'every row shows once');
  eq(C.flatByDay([]), []);
});
check('flat By Employee: one card per person A-Z; the same name at two companies is ONE card, days in date order, both rows of a double-clocked day kept', () => {
  const p = C.flatByPerson(FLAT);
  eq(p.map(e => e.name), ['Émile Test', 'Test Alpha', 'Test Mike', 'test oscar', 'Test Zulu']);
  const alpha = p[1];
  eq(alpha.rows.map(at), ['filifera:f1@2026-10-05', 'filifera:f1@2026-10-06', 'slane:s1@2026-10-06', 'slane:s1@2026-10-07']);
  eq([alpha.totals.rows, alpha.totals.days, alpha.totals.people], [4, 3, 1], '4 rows on 3 calendar days, 1 person');
  eq(alpha.totals.worked_min, 300 + 480 * 3);
  eq(alpha.totals.warn, 1);
  eq(alpha.job, 'Harvest Tech', 'the job from their latest day');
  ok(!('company' in alpha) && !('department' in alpha), 'a flat card names no company or department');
  eq(p.reduce((a, e) => a + e.rows.length, 0), FLAT.length, 'every row lands on exactly one card');
});
check('flat: one person\'s two rows on the same day run in clock-in order (then company order), in both layouts and the CSV', () => {
  const two = [
    row({ company: 'filifera', uuid: 'f9', name: 'Test Quill', dept: 'Packaging', date: '2026-10-06', job: 'Packager', extra: { first_in: '2026-10-06T16:55:00Z' } }),
    row({ company: 'wafgus', uuid: 'w9', name: 'Test Quill', dept: 'Operations', date: '2026-10-06', job: 'Office', extra: { first_in: '2026-10-06T15:55:00Z' } }),
    row({ company: 'slane', uuid: 's9', name: 'Test Quill', dept: 'Harvest', date: '2026-10-07', extra: { first_in: null } }),
    row({ company: 'filifera', uuid: 'f9', name: 'Test Quill', dept: 'Packaging', date: '2026-10-07', extra: { first_in: '2026-10-07T16:00:00Z' } }),
  ];
  const card = C.flatByPerson(two);
  eq(card.length, 1, 'three companies, one person');
  eq(card[0].rows.map(r => r.company + '@' + r.work_date), ['wafgus@2026-10-06', 'filifera@2026-10-06', 'filifera@2026-10-07', 'slane@2026-10-07'], 'earliest first; no clock-in goes last');
  eq(C.flatByDay(two).map(d => d.rows.map(r => r.company)), [['filifera', 'slane'], ['wafgus', 'filifera']]);
  eq(parseCsv(C.buildCsv(two, { flat: true })).slice(1).map(c => c[1]), ['Waf & Gus', 'Filifera', 'Filifera', 'Slane']);
});
check('flat: two people with one name at the SAME company stay two; a nameless employee never merges with anyone', () => {
  const twins = [
    row({ company: 'filifera', uuid: 't1', name: 'Test Twin', dept: 'Trim', date: '2026-10-06' }),
    row({ company: 'filifera', uuid: 't2', name: 'Test Twin', dept: 'Packaging', date: '2026-10-06' }),
    row({ company: 'slane', uuid: 't3', name: 'test twin', dept: 'Harvest', date: '2026-10-07' }),
    row({ company: 'slane', uuid: 'n1', name: '', dept: 'Harvest', date: '2026-10-06' }),
    row({ company: 'wafgus', uuid: 'n2', name: '', dept: 'Sales', date: '2026-10-06' }),
  ];
  const p = C.flatByPerson(twins);
  eq(p.length, 4, 'two nameless cards + two Test Twin cards');
  const tw = p.filter(e => C.personKey(e.name) === 'test twin').map(e => e.rows.map(r => r.company + ':' + r.employee_uuid));
  eq(tw, [['filifera:t1', 'slane:t3'], ['filifera:t2']], 'the second company joins the first same-name person');
  eq(C.flatByDay(twins).find(d => d.date === '2026-10-06').totals.people, 4);
  eq(C.personKey('  Émile   TEST '), 'emile test');
});
check('layout: a saved view is flat and hides the company chips and department select; Everyone keeps them and Company > Department', () => {
  eq(C.layoutFor(null), { flat: false, companyChips: true, deptSelect: true }, 'Everyone');
  eq(C.layoutFor(V({ company: 'wafgus', department: 'Sales' })), { flat: true, companyChips: false, deptSelect: false }, 'any view, not just one');
  const g = C.groupByDay(FLAT);
  eq(g[1].companies.map(c => c.company), ['filifera', 'slane', 'wafgus', 'imperial'], 'Everyone By Day still groups by company');
  eq(C.groupByEmployee(FLAT).map(c => [c.company, c.departments.map(d => d.department)]),
    [['filifera', ['Packaging', 'Trim']], ['slane', ['Harvest']], ['wafgus', ['Sales']], ['imperial', ['No department']]], 'Everyone By Employee still groups by company and department');
  eq(C.groupByEmployee(FLAT).reduce((a, c) => a + c.departments.reduce((b, d) => b + d.employees.length, 0), 0), 6, 'and keeps one card per company login');
});
check('Job column: kept unless nobody in the view has a job title', () => {
  ok(C.anyJob(FLAT), 'jobs present');
  ok(!C.anyJob(FLAT.map(r => Object.assign({}, r, { job_title: '' }))), 'all blank');
  ok(!C.anyJob(FLAT.map(r => Object.assign({}, r, { job_title: r.company === 'filifera' ? '  ' : null }))), 'blank and missing');
  ok(!C.anyJob([]) && !C.anyJob(null), 'no rows');
});
check('CSV in a view: same columns (Company and Department stay for spreadsheets), each date sorted by name like the screen', () => {
  const p = parseCsv(C.buildCsv(FLAT, { flat: true }));
  eq(p[0], [...C.CSV_COLUMNS], 'columns');
  eq(p.slice(1).map(c => c[0] + ' ' + c[3] + ' ' + c[1]), [
    '2026-10-05 Test Alpha Filifera',
    '2026-10-06 Émile Test Imperial', '2026-10-06 test alpha Filifera', '2026-10-06 Test  ALPHA Slane', '2026-10-06 Test Zulu Waf & Gus',
    '2026-10-07 Test Alpha Slane', '2026-10-07 Test Mike Filifera', '2026-10-07 test oscar Waf & Gus']);
  eq(parseCsv(C.buildCsv(FLAT)).slice(1).filter(c => c[0] === '2026-10-06').map(c => c[1]), ['Filifera', 'Slane', 'Waf & Gus', 'Imperial'], 'Everyone keeps company order');
});
check('page: a view hides the company chips + department select and renders the flat layout; print and CSV follow it; Everyone renders as before', () => {
  ok(/function layout\(\) \{ return C\.layoutFor\(activeView\(\), \{ manager: managerMode\(\) \}\); \}/.test(block('ts-app')), 'layout() must follow the active view, and a manager is always flat');
  const rc = appFn('renderControls');
  ok(rc.includes("$('coChips').hidden = !lay.companyChips;") && rc.includes("$('deptIn').hidden = !lay.deptSelect;"), 'renderControls must hide the chips and department box in a view');
  ok(!/\$\('(q|flagChip|moreWrap|presets|presetIn)'\)\.hidden/.test(block('ts-app')), 'search, Flagged only, presets and More must stay');
  const r = appFn('render');
  ok(/if \(!lay\.companyChips\) S\.coSel = \[\];/.test(r) && /if \(!lay\.deptSelect\) S\.dept = '';/.test(r), 'a hidden control must stop filtering');
  const c = appFn('renderContent');
  ok(c.includes("if (lay.flat) setHTML(el, S.view === 'emp' ? flatEmpView(rows, crew, gm) : flatDayView(rows, C.anyJob(base), crew, gm));"), 'a view renders flat (with the crew lines not on Gusto it shows, and the days paid by Gusto off-cycle)');
  ok(c.includes("else setHTML(el, S.view === 'emp' ? empView(rows, gm) : dayView(rows, gm));"), 'Everyone renders grouped (and the days paid by Gusto off-cycle)');
  const nc = c.slice(c.indexOf('off.length === sel.length'), c.indexOf('const names = off.map(coName)'));
  ok(/const inView = layout\(\)\.flat && activeView\(\);/.test(nc) && /inView\.label/.test(nc) && !/coName|department/.test(nc) && /return;/.test(nc),
    'the "not connected" empty state in a view names the view, never a company');
  for (const f of ['flatDayView', 'flatEmpView']) ok(!/coName|department|groupRow|co-head|dept-head|groupBy(Day|Employee)/.test(appFn(f)), f + ' names a company or department');
  ok(/C\.flatByDay\(rows\)/.test(appFn('flatDayView')) && /C\.flatByPerson\(rows\)/.test(appFn('flatEmpView')), 'flat views use the TSCore groupings');
  ok(/empCard\(e, null\)/.test(appFn('flatEmpView')) && /\$\{coKey \? h` <span class="emp-ctx print-only">/.test(appFn('empCard')), 'a flat card never prints the company line');
  ok(/layout\(\)\.flat \? \[\] : \[/.test(appFn('renderPrintHead')), 'print header lists companies and departments only outside a view');
  ok(/C\.buildCsv\(rows, \{ companyName: coName, flat: layout\(\)\.flat, edits: editsLoaded\(\) \}\)/.test(appFn('exportCsv')), 'CSV follows the layout');
  ok(/function dayRow\(r\) \{ return dayRowOf\(r, true\); \}/.test(block('ts-app')), 'dayRow stays a one-argument .map() callback with the Job column');
  ok(/@media \(max-width:1295\.98px\)\{[\s\S]*?table\.ts\.day-t\.nojob\{min-width:/.test(src), 'a table without the Job column needs its own min-width');
});
// ---------------------------------------------------------------------------------------------
// 6c. views given to a sign-in (ts_view_grants): a manager sees exactly the people in their views,
//     on the flat list, with only their own views as tabs. Mirrors ts_can_view(company, department,
//     employee_uuid) in supabase/ts-view-grants.sql.
// ---------------------------------------------------------------------------------------------
const KNOWN = C.normViews([
  { id: 'trim', label: 'Test Trim', sort: 10, members: [{ company: 'filifera', department: 'Trim' }] },
  { id: 'golf', label: 'Test Golf Crew', sort: 20, members: [{ company: 'filifera', employee_uuid: 'u7' }] },
  { id: 'harvest', label: 'Test Harvest', sort: 30, members: [{ company: 'slane', department: 'Harvest' }] },
]);
const MGR = (views, grants, extra) => Object.assign({ email: 'm@wizardtrees.com', active: true, is_admin: false,
  grants: grants || [], views: C.viewsFor(views, KNOWN) }, extra || {});
const seen = v => C.filterRows(ROWS, { viewer: v }).map(r => r.employee_uuid + '@' + r.work_date).sort();
check('view grants: a person member reaches that person at that company on every day, whatever their department', () => {
  eq(seen(MGR(['golf'])), ['u7@2026-10-05', 'u7@2026-10-07']);
  ok(C.canView(MGR(['golf']), 'filifera', 'Anything', 'u7') && !C.canView(MGR(['golf']), 'slane', 'Trim', 'u7'), 'company must match');
  ok(!C.canView(MGR(['golf']), 'filifera', 'Trim'), 'no uuid given: a person member cannot match');
});
check('view grants: a department member reaches that department at that company only; two views are the union; grants add on top', () => {
  eq(seen(MGR(['trim'])), ['u1@2026-10-05', 'u1@2026-10-06', 'u2@2026-10-06', 'u7@2026-10-05']);
  eq(seen(MGR(['trim', 'golf'])), ['u1@2026-10-05', 'u1@2026-10-06', 'u2@2026-10-06', 'u7@2026-10-05', 'u7@2026-10-07']);
  eq(seen(MGR(['golf'], [{ company: 'slane', department: '*' }])), ['u4@2026-10-06', 'u7@2026-10-05', 'u7@2026-10-07']);
  eq(seen(MGR(['harvest'])), ['u4@2026-10-06']);
});
check('view grants: turned off, nothing given, an unknown view, or a reserved department ("*", "@uuid:") sees nothing', () => {
  eq(seen(MGR(['trim'], [], { active: false })), [], 'inactive');
  eq(seen(MGR([])), [], 'no views, no grants');
  eq(seen(MGR(['no-such-view'])), [], 'a view whose members are unknown here');
  eq(seen(Object.assign(MGR([]), { views: [{ id: 'x', known: true, members: [{ company: 'filifera', department: '*' }] }] })), [], "a view's '*' department is not every department");
  eq(seen(Object.assign(MGR([]), { views: [{ id: 'x', known: true, members: [{ company: 'filifera', department: '@uuid:u7' }] }] })), [], "'@uuid:' department");
  eq(seen(MGR([], [{ company: 'filifera', department: '@uuid:u7' }])), [], "an '@uuid:' grant department");
  eq(seen({ active: true, is_admin: true, grants: [], views: [] }).length, ROWS.length, 'admin still sees everything');
});
check('viewsFor: ids or {id,label,sort} resolve to views with members, in tab order; unknown ones are kept by name, known:false', () => {
  const vs = C.viewsFor(['harvest', 'trim', 'trim', { id: 'gone', label: 'Old Crew', sort: 5 }, '', null], KNOWN);
  eq(vs.map(v => [v.id, v.label, v.known, v.members.length]), [['gone', 'Old Crew', false, 0], ['trim', 'Test Trim', true, 1], ['harvest', 'Test Harvest', true, 1]]);
  eq(C.viewsFor([{ id: 'trim', label: 'stale label', sort: 99 }], KNOWN)[0].label, 'Test Trim', 'ts_views is the source of a label');
  eq(C.viewsFor(null, KNOWN), []);
});
check('crewsFor: admin = Everyone + every view; manager = only their views, "All my people" last when they also have grants; unknown members = no tabs', () => {
  const a = C.crewsFor({ active: true, is_admin: true, grants: [] }, KNOWN);
  eq([a.everyone, a.list.map(c => c.id)], [true, ['trim', 'golf', 'harvest']]);
  const one = C.crewsFor(MGR(['golf']), KNOWN);
  eq([one.everyone, one.list.map(c => c.id), one.pending.length], [false, ['golf'], 0]);
  eq(C.crewsFor(MGR(['harvest', 'trim']), KNOWN).list.map(c => c.id), ['trim', 'harvest'], 'two views, tab order');
  const mix = C.crewsFor(MGR(['golf'], [{ company: 'slane', department: 'Harvest' }]), KNOWN).list;
  eq(mix.map(c => [c.id, c.label, !!c.all]), [['golf', 'Test Golf Crew', false], [C.ALL_MINE, 'All my people', true]]);
  ok(!C.VIEW_ID_RE.test(C.ALL_MINE), '"All my people" can never collide with a view id');
  const pend = C.crewsFor(MGR(['golf', 'missing']), KNOWN);
  eq([pend.everyone, pend.list.length, pend.pending.map(v => v.id).sort()], [false, 0, ['golf', 'missing']], 'members unknown: no tabs, and still no Everyone');
  eq(C.crewsFor(MGR([], [{ company: '*', department: '*' }]), KNOWN).list, [], 'grants only: no tabs');
  eq(C.crewsFor(MGR(['trim'], [], { active: false }), KNOWN).list, [], 'turned off: no tabs');
  ok(!C.crewsFor(MGR(['trim']), KNOWN).everyone, 'a manager never gets Everyone');
});
check('number columns line up: est. and + hang to the right of the number, never push it left; totals use the same padding', () => {
  ok(/\.ts \.nslot abbr\.est\{position:absolute;left:100%/.test(src) && /\.ts \.nslot \.plus\{position:absolute;left:100%/.test(src), 'est. and + must sit outside the number');
  ok(/\.ts th\.c-ot,\.ts td\.c-ot\{padding-right:38px\}/.test(src) && /\.ts th\.c-hours,\.ts td\.c-hours\{padding-right:18px\}/.test(src), 'header and cells share the reserved padding');
  ok(/<span class="nslot"><span class="ot">\$\{hrs\(ot\)\}<\/span>/.test(appFn('otCell')), 'otCell wraps the number in a slot');
  ok((src.match(/class="num c-hours">\$\{(minCell|hrs)\(t\.worked_min\)\}/g) || []).length === 2, 'group and total Hours cells need c-hours (else 8px off)');
  ok(/class="num c-hours" title="Hours worked/.test(src) && /class="num c-ot">OT<\/th>/.test(src), 'headers carry the column classes');
});
check('break policy line: one quiet sentence; company names only where the page shows companies', () => {
  const nm = { filifera: 'Filifera', slane: 'Slane', wafgus: 'Waf & Gus', imperial: 'Imperial' };
  eq(C.breakPolicyText(['filifera', 'slane', 'wafgus', 'imperial'], k => nm[k]),
    'Breaks: a paid rest break every 4 hours (10 min at Imperial, 15 min at Filifera, Slane and Waf & Gus), and an unpaid 30-min meal by the 5th hour (a second after 10 hours).');
  eq(C.breakPolicyText(['imperial', 'wafgus'], null), 'Breaks: a paid 10 or 15-min rest break every 4 hours, and an unpaid 30-min meal by the 5th hour (a second after 10 hours).', 'a crew list never names companies');
  eq(C.breakPolicyText(['filifera', 'wafgus'], null), 'Breaks: a paid 15-min rest break every 4 hours, and an unpaid 30-min meal by the 5th hour (a second after 10 hours).', 'Filifera moved to 15-min rests on 2026-10-12');
  eq(C.breakPolicyText(['wafgus'], null), 'Breaks: a paid 15-min rest break every 4 hours, and an unpaid 30-min meal by the 5th hour (a second after 10 hours).');
  ok(/C\.breakPolicyText\(keys, lay\.flat \? null : coName, S\.region\)/.test(src), 'renderPolicy must pass no names in a flat (crew) layout and the active region');
  const rp = appFn('renderPolicy');
  ok(/setHTML\(el, h`<span class="pol-k">Break policy<\/span>/.test(rp) && !/innerHTML/.test(rp), 'the policy box goes through setHTML(h``), never raw HTML');
  ok(/\.policy\{display:flex[^}]*border-left:3px solid var\(--accent\)/.test(src), 'the policy is a highlighted box, not fine print');
});
check('marks explain themselves on click or tap: i, est., note and flag pills open a bubble (hover alone did nothing on phones)', () => {
  ok(/<div id="tipPop" class="tip-pop" role="tooltip" hidden><\/div>/.test(src), 'the shared bubble element is missing');
  ok(/const TIP_SEL = '\.infomark, abbr\.est, \.notemark, \.flag';/.test(src), 'the marks that open the bubble');
  const oc = appFn('onClick');
  ok(/const tipEl = e\.target\.closest\(TIP_SEL\);/.test(oc) && /showTip\(tipEl\)/.test(oc), 'a click on a mark must open its bubble');
  ok(/t\.textContent = text;/.test(appFn('showTip')), 'the bubble text must go in as text, never HTML');
  ok(/e\.key === 'Enter' \|\| e\.key === ' '/.test(src), 'Enter or Space on a focused mark opens it too');
  ok(!/hover for why|hover to read it/.test(src), 'the Key still says hover');
});
check('full viewer (every company and department granted, not admin): the admin\'s page with their views as tabs, no Admin', () => {
  const ALL = [{ company: '*', department: '*' }];
  const fv = MGR(['harvest', 'trim', 'golf'], ALL);
  ok(C.fullViewer(fv), 'a (*,*) grant makes a full viewer');
  const c = C.crewsFor(fv, KNOWN);
  eq([c.everyone, c.list.map(x => x.id)], [true, ['trim', 'golf', 'harvest']], 'Everyone + their views in tab order, no "All my people"');
  ok(!C.fullViewer(MGR(['trim'], [{ company: '*', department: 'Trim' }])), 'a partial grant is still a manager');
  ok(!C.fullViewer(MGR(['trim'], ALL, { active: false })), 'turned off: not a full viewer');
  ok(!C.fullViewer({ active: true, is_admin: true, grants: ALL }), 'an admin is an admin, not a full viewer');
  eq(C.crewsFor(MGR(['trim', 'missing'], ALL), KNOWN).list.map(x => x.id), ['trim'], 'a view whose members did not load is left out, Everyone still works');
  ok(/function managerMode\(\) \{[^}]*!C\.fullViewer\(v, S\.region\)/.test(src), 'managerMode must exclude full viewers (they get the grouped Everyone page), in California only');
  ok(/\$\('adminBtn'\)\.hidden = !\(me && me\.is_admin\)/.test(src), 'the Admin button stays admins-only');
});
check('pickCrew: a ?view= link the sign-in may use, else the remembered tab, else Everyone (admin) or the first view (manager)', () => {
  const admin = C.crewsFor({ active: true, is_admin: true }, KNOWN), mgr = C.crewsFor(MGR(['harvest', 'golf']), KNOWN);
  eq(C.pickCrew(admin, 'harvest', 'trim'), { id: 'harvest', fromLink: true }, 'admin: any view');
  eq(C.pickCrew(admin, '', 'trim'), { id: 'trim', fromLink: false }, 'remembered');
  eq(C.pickCrew(admin, 'nope', ''), { id: '', fromLink: false }, 'admin default is Everyone');
  eq(C.pickCrew(mgr, 'trim', ''), { id: 'golf', fromLink: false }, 'a manager cannot open a view that is not theirs: ignored, first view');
  eq(C.pickCrew(mgr, 'harvest', 'golf'), { id: 'harvest', fromLink: true });
  eq(C.pickCrew(mgr, '', 'trim'), { id: 'golf', fromLink: false }, "another sign-in's remembered tab is not theirs");
  eq(C.pickCrew(C.crewsFor(MGR([]), KNOWN), 'trim', 'trim'), { id: '', fromLink: false }, 'no views');
});
check('describeAccess: views by name, then grants, in plain words', () => {
  eq(C.describeAccess({ is_admin: false, views: ['harvest', 'trim'], grants: [] }, KNOWN), 'Test Trim, Test Harvest');
  eq(C.describeAccess({ is_admin: false, views: ['golf'], grants: [{ company: 'slane', department: '*' }] }, KNOWN), 'Test Golf Crew · Slane: all departments');
  eq(C.describeAccess({ is_admin: false, views: [], grants: [] }, KNOWN), 'Nothing yet');
  eq(C.describeAccess({ is_admin: false, views: null, grants: [{ company: '*', department: '*' }] }, KNOWN), 'All CA', 'before view grants exist');
  eq(C.describeAccess({ is_admin: true, views: ['trim'] }, KNOWN), 'Everything');
});
check("a manager's companies and departments include their views' (sync indicator, previews)", () => {
  const cos = ['filifera', 'slane', 'wafgus', 'imperial'].map(key => ({ key, region: 'CA' }));
  eq(C.visibleCompanyKeys(MGR(['harvest']), cos, [], 'CA', []), ['slane']);
  eq(C.visibleCompanyKeys(MGR(['golf'], [{ company: 'imperial', department: 'Trim' }]), cos, [], 'CA', []), ['filifera', 'imperial']);
  const ppl = [{ company: 'filifera', employee_uuid: 'u7', department: 'Packaging', active: true }, { company: 'filifera', employee_uuid: 'u1', department: 'Trim', active: true }];
  eq(C.departmentOptions(ppl, [], { viewer: MGR(['golf']) }), ['Packaging'], 'a person member brings their department');
});
check('layout: a manager is always flat (with or without a view); an admin is flat only inside a view', () => {
  eq(C.layoutFor(null, { manager: true }), { flat: true, companyChips: false, deptSelect: false });
  eq(C.layoutFor(null, { manager: false }), { flat: false, companyChips: true, deptSelect: true });
  eq(C.layoutFor(KNOWN[0], { manager: false }).flat, true);
});
check('Admin > Sign-ins Save: views go out only when a box changed and the views were read; a failed read or an unlisted view never drops a grant', () => {
  eq(C.viewsToSave(new Set(['crew']), ['crew'], null), { views: ['crew'], changed: false }, 'ts_views read failed: leave them alone');
  eq(C.viewsToSave(new Set([]), ['crew'], null), { views: ['crew'], changed: false }, 'read failed and the form shows no boxes: still nothing sent');
  eq(C.viewsToSave(new Set(['crew']), ['crew'], ['crew', 'grow']), { views: ['crew'], changed: false }, 'nothing ticked or unticked');
  eq(C.viewsToSave(new Set(['grow', 'crew']), ['crew'], ['crew', 'grow']), { views: ['crew', 'grow'], changed: true }, 'ticked one');
  eq(C.viewsToSave(new Set([]), ['crew'], ['crew', 'grow']), { views: [], changed: true }, 'unticked the only one');
  eq(C.viewsToSave(new Set([]), ['new-elsewhere'], ['crew']), { views: ['new-elsewhere'], changed: false }, 'a view this page does not list (made in another tab) is kept');
  eq(C.viewsToSave(new Set(['crew']), ['new-elsewhere'], ['crew']), { views: ['crew', 'new-elsewhere'], changed: true }, 'and kept when another box changes');
  eq(C.viewsToSave(new Set(['crew']), [], []), { views: [], changed: false }, 'a box for a view that is gone sends nothing');
  const se = appFn('saveEditor');
  ok(/C\.viewsToSave\(ed\.views, ed\.viewsBefore, viewsKnown\(\) \? S\.views\.map\(v => v\.id\) : null\)/.test(se), 'saveEditor must go through C.viewsToSave with viewsKnown()');
  ok(!/\.filter\(id => S\.views\.some/.test(se), 'saveEditor must not filter the ids against S.views itself');
  ok(/function viewsKnown\(\) \{ return DEMO \|\| S\.viewsState === 'ok'; \}/.test(block('ts-app')), 'viewsKnown()');
  const vf = appFn('viewsFieldset');
  ok(/if \(!viewsKnown\(\)\)/.test(vf) && vf.includes("Views couldn't load, so saving leaves this sign-in's views as they are") && /data-act="views-retry"/.test(vf), 'a failed views read says so in the editor, with Try again');
  ok(/listFailed \? h`<p class="hint">The sign-ins list couldn't load/.test(vf) && /S\.accessState === 'error'/.test(vf), "a failed sign-ins list is not reported as a missing migration");
  const la = appFn('loadAccess');
  ok(/S\.accessState = 'error'/.test(la) && /S\.accessState = 'ok'/.test(la), 'loadAccess records whether the list loaded');
  ok(/case 'views-retry': syncEditor\(\);/.test(block('ts-app')) && /case 'access-retry': syncEditor\(\);/.test(block('ts-app')), 'Try again keeps what was typed on the form');
  ok(/u\.email \+ \(u\.active \? '' : ' \(off\)'\)/.test(appFn('viewsListHtml')), 'Admin > Views "Given to" marks a turned-off sign-in');
});
check('Admin > Views "Copy link" is the live page with ?view=<id>', () => {
  eq(C.LIVE_URL, 'https://claude759.github.io/salt-flat/timesheets.html');
  eq(C.viewLink('trim-crew'), 'https://claude759.github.io/salt-flat/timesheets.html?view=trim-crew');
  eq(C.viewLink('a b'), 'https://claude759.github.io/salt-flat/timesheets.html?view=a%20b', 'encoded');
  ok(/case 'v-link': copyLink\(C\.viewLink\(d\.id\)\)/.test(block('ts-app')), 'the button must copy C.viewLink');
  const cl = appFn('copyLink');
  ok(/navigator\.clipboard\.writeText\(url\)/.test(cl) && /execCommand\('copy'\)/.test(cl) && /window\.prompt\(/.test(cl), 'clipboard, then a hidden field, then a box to copy from');
});
check('page: ts_me views, the set-views RPC after save_user, previews carry views, deep links, one-line sync for flat pages', () => {
  const app = block('ts-app');
  ok(/views: Array\.isArray\(me\.views\)/.test(appFn('normMe')), 'normMe keeps ts_me().views');
  const se = appFn('saveEditor');
  const save = se.indexOf("sb.rpc('ts_admin_save_user'"), setv = se.indexOf("sb.rpc('ts_admin_set_user_views', { p_email: email, p_views: views })");
  ok(save > 0 && setv > save, 'ts_admin_set_user_views({ p_email, p_views }) must run after ts_admin_save_user');
  ok(/if \(viewsChanged\) \{/.test(se) && /viewGrantsReady\(\) && /.test(se), 'views are sent only when they changed, and only once the server has view grants');
  ok(/views: \(u\.views \|\| \[\]\)\.slice\(\)/.test(appFn('previewOf')), 'Preview carries the sign-in\'s views');
  ok(/const LINK_VIEW = C\.VIEW_ID_RE\.test\(QV\) \? QV : '';/.test(app) && /C\.pickCrew\(crewInfo\(\), LINK_VIEW, S\.crew\)/.test(appFn('applyLinkView')), '?view=<id> goes through pickCrew');
  ok(/view: \(QV === 'emp' \|\| QV === 'day' \? QV : store\.get\('view', 'day'\)\) === 'emp'/.test(app), '?view=emp still opens By Employee');
  const rf = appFn('renderFresh');
  const flat = rf.slice(rf.indexOf('if (layout().flat)'), rf.indexOf('return;', rf.indexOf('if (layout().flat)')));
  ok(flat.length > 40 && !/coName|items\.map/.test(flat), 'the flat sync popover must not name a company');
  const rc = appFn('renderContent');
  ok(/ci\.everyone \? h`<button type="button" class="btn" data-act="crew" data-crew="">Show everyone<\/button>` : ''/.test(rc), 'a manager is never offered Everyone');
  ok(/if \(!S\.viewer\) store\.set\('savedView'/.test(appFn('chooseCrew')), 'a preview never changes the admin\'s remembered tab');
});
// ---------------------------------------------------------------------------------------------
// 7. flags and breaks
// ---------------------------------------------------------------------------------------------
const SPEC_FLAGS = ['no_meal', 'late_meal', 'short_meal', 'no_second_meal', 'few_rest', 'short_rest', 'break_open', 'missed_out', 'long_day', 'type_unsure', 'gusto_mismatch',
  // the producer's data-error flags (2026-10-24): warnings, labelled on the board
  'tiny_shift', 'midnight_split', 'long_rest', 'long_meal', 'shift_overlap',
  // a person who clocks in outside Pacific time (the producer's personAway, review 2026-10-25): an info note
  'other_zone',
  // the page's own (2026-10-30, C.placeFlag): a deleaf crew shift whose job does not fit where it was clocked in. Never on a
  // ts_days row (section 20)
  'job_place',
  // the page's own too (Gianni 2026-11-09: clock-in tap fix, C.clockInTap): a morning tap that closed the day before's open
  // shift. Never on a ts_days row (section 25)
  'clockin_tap'];
// the codes a ts_days row can carry (the producer's): every one but the page's own
const ROW_FLAGS = SPEC_FLAGS.filter(c => c !== 'job_place' && c !== 'clockin_tap');
check('flag codes match the spec exactly; labels and messages exist; type_unsure is info', () => {
  eq([...C.FLAG_CODES].sort(), [...SPEC_FLAGS].sort());
  for (const c of SPEC_FLAGS) ok(C.flagLabel({ code: c }) && C.flagMsg({ code: c }), c);
  eq(C.flagSev({ code: 'type_unsure' }), 'info'); eq(C.flagSev({ code: 'no_meal' }), 'warn');
  eq(C.flagMsg({ code: 'few_rest', msg: '1 rest break, 2 expected for 8.00 h' }), '1 rest break, 2 expected for 8.00 h', 'producer msg wins');
  eq(C.flagLabel({ code: 'brand_new_code' }), 'brand new code', 'unknown codes still render');
  eq(C.sortFlags([W('type_unsure', 'info'), W('gusto_mismatch'), W('no_meal')]).map(f => f.code), ['no_meal', 'gusto_mismatch', 'type_unsure']);
});
check('flags cell: warnings are pills, info notes are one quiet "i" mark (never a pill), and only warnings count', () => {
  const info = C.flagsHtml([W('type_unsure', 'info')]).html;
  ok(!/class="flag\b/.test(info), 'an info flag rendered as a pill: ' + info);
  eq((info.match(/class="infomark"/g) || []).length, 1, 'one info mark');
  ok(/title="m type_unsure"/.test(info), 'the mark\'s tooltip lists the note');
  const both = C.flagsHtml([W('type_unsure', 'info'), W('no_meal'), { code: 'brand_new', sev: 'info', msg: 'second <note>' }]).html;
  eq((both.match(/class="flag warn"/g) || []).length, 1, 'one warning pill');
  eq((both.match(/class="infomark"/g) || []).length, 1, 'several info notes still make one mark');
  ok(both.includes('title="m type_unsure\nsecond &lt;note&gt;"'), 'every note in the tooltip, escaped: ' + both);
  ok(both.indexOf('flag warn') < both.indexOf('infomark'), 'the mark comes after the pills');
  eq(C.flagsHtml([]).html, ''); eq(C.flagsHtml(null).html, '');
  ok(!/flag info|class="flag \$\{/.test(src), 'the page still builds an info pill somewhere');
  eq(C.totals([row({ company: 'filifera', uuid: 'i1', name: 'Test Info', dept: 'Trim', date: '2026-10-06', flags: [W('type_unsure', 'info')] })]).warn, 0, 'info notes are not counted as flags');
});
check('gaps between shifts (off the clock) are measured', () => {
  const s = [{ in: '2026-10-06T10:00:00-07:00', out: '2026-10-06T13:30:00-07:00' }, { in: '2026-10-06T14:15:00-07:00', out: '2026-10-06T18:00:00-07:00' }];
  eq(C.shiftGaps(s).map(g => g.min), [45]);
  eq(C.shiftGaps(s)[0].meal, true, '45 min counts as a meal period');
  eq(C.shiftGaps([s[0], { in: s[1].in, out: null }]).length, 1, 'gap before an open shift still counts');
  eq(C.shiftGaps([{ in: s[0].in, out: null }, s[1]]).length, 0, 'no gap after an open shift');
});
check("gap minutes use Gusto's (and the producer's) truncated minutes, so the chip agrees with no_meal", () => {
  // 11:59:10 to 12:28:50 is 29 min 40 s: Gusto and the producer count 29 (no meal), rounding would say 30
  const g = C.shiftGaps([{ in: '2026-10-06T07:00:00-07:00', out: '2026-10-06T11:59:10-07:00' }, { in: '2026-10-06T12:28:50-07:00', out: '2026-10-06T16:00:00-07:00' }]);
  eq(g.map(x => [x.min, x.meal]), [[29, false]]);
  const g2 = C.shiftGaps([{ in: '2026-10-06T07:00:00-07:00', out: '2026-10-06T11:59:50-07:00' }, { in: '2026-10-06T12:29:05-07:00', out: '2026-10-06T16:00:00-07:00' }]);
  eq(g2.map(x => [x.min, x.meal]), [[30, true]], '11:59:50 to 12:29:05 is 30 in Gusto minutes');
  eq(C.gustoMinute('2026-10-06T23:59:59-07:00') - C.gustoMinute('2026-10-06T23:00:00-07:00'), 60, '11:59:59 PM counts as midnight');
  eq(C.gustoMinute('2026-10-06T10:32:59-07:00') - C.gustoMinute('2026-10-06T10:32:00-07:00'), 0, 'seconds are dropped');
  ok(isNaN(C.gustoMinute(null)) && isNaN(C.gustoMinute('nope')), 'bad input is NaN');
  eq(C.shiftGaps([{ in: '2026-10-06T07:00:00-07:00', out: '2026-10-06T12:00:20-07:00' }, { in: '2026-10-06T12:00:40-07:00', out: '2026-10-06T16:00:00-07:00' }]).length, 0, 'a same-minute re-punch is no gap');
});
check('hours-entered days never carry long_day; other flags and other days keep theirs', () => {
  const he = C.normRow({ id: 'x', company: 'imperial', employee_uuid: 'h1', work_date: '2026-10-05', hours_only: true,
    flags: [{ code: 'long_day', sev: 'warn', msg: 'm' }, { code: 'gusto_mismatch', sev: 'warn', msg: 'm' }] });
  eq(he.flags.map(f => f.code), ['gusto_mismatch']);
  const clocked = C.normRow({ id: 'y', company: 'imperial', employee_uuid: 'h2', work_date: '2026-10-05', hours_only: false, flags: [{ code: 'long_day', sev: 'warn', msg: 'm' }] });
  eq(clocked.flags.map(f => f.code), ['long_day']);
  ok(D.build('2026-10-08T18:30:00Z').rows.filter(r => r.hours_only).every(r => !r.flags.some(f => f.code === 'long_day')), 'demo hours-entered days');
});
check('Custom date fields: half-typed years are ignored and the fields are never overwritten while Custom is on', () => {
  const app = block('ts-app');
  const fn = name => {   // one function's source: a one-liner, or up to its closing brace at two-space indent
    const m = app.match(new RegExp('function ' + name + '\\([^)]*\\) \\{(?:[^\\n]*\\}\\n|[\\s\\S]*?\\n  \\})'));
    ok(m, 'no ' + name + '()'); return m[0];
  };
  const apply = fn('applyCustom');
  ok(/inCustomWindow\(a\)/.test(apply) && /inCustomWindow\(b\)/.test(apply), 'applyCustom must check both dates against the window');
  ok(!/\.value\s*=[^=]/.test(apply), 'applyCustom writes into a date field');
  ok(/CUSTOM_MIN = '20[2-9]\d-01-01'/.test(app) && /s >= CUSTOM_MIN/.test(fn('inCustomWindow')), 'a year floor, so 0202-09-26 from a half-typed 2025 is ignored');
  ok(/if \(!custom\) \{ \$\('fromIn'\)\.value = S\.from; \$\('toIn'\)\.value = S\.to; \}/.test(fn('renderControls')), 'renderControls may only fill the fields when Custom is off');
  ok(/addEventListener\('change', onCustomChange\)/.test(app) && /setTimeout\(applyCustom, \d{3}\)/.test(fn('onCustomChange')), "'change' settles before loading");
  // Chrome's keystroke-by-keystroke values for typing 2025 into the year: none may load
  for (const s of ['0002-09-26', '0020-09-26', '0202-09-26']) ok(!(C.isIsoDate(s) && s >= '2020-01-01'), s + ' would load');
});
check('presets roll over in a tab left open (reload and the visibility / minute checks re-read today)', () => {
  const app = block('ts-app');
  ok(/async function reload\(quiet\) \{\s*rollPreset\(\);/.test(app), 'reload() must start by moving the preset to today');
  ok(/function rolledPreset\(\) \{[\s\S]*?C\.presetRange\(S\.preset, today\(\), regionDef\(\)\)/.test(app), 'rolledPreset() recomputes from today() on the active region\'s calendar');
  ok(/visibilitychange[\s\S]{0,300}rolledPreset\(\)/.test(app), 'coming back to the tab checks for a rolled preset');
  ok(/setInterval\(\(\) => \{[\s\S]{0,200}rolledPreset\(\)/.test(app), 'a tab kept on screen checks too');
  eq(C.presetRange('period', '2026-10-10'), { from: '2026-10-10', to: '2026-10-23' }, 'Sat Oct 10 is the next period');
  eq(C.presetRange('week', '2026-10-10'), { from: '2026-10-10', to: '2026-10-16' }, 'and the next week');
});
check('freshness strip text', () => {
  const now = new Date('2026-10-08T18:00:00Z');   // 11:00 AM PDT
  eq(C.freshness({ key: 'imperial', connected: false }, now).sync, 'Not connected yet');
  eq(C.freshness({ key: 'filifera', connected: true, last_sync_at: '2026-10-08T17:20:00Z' }, now).sync, 'Synced 10:20 AM');
  eq(C.freshness({ key: 'filifera', connected: true, last_sync_at: '2026-10-08T04:20:00Z' }, now).sync, 'Synced yesterday, 9:20 PM');
  eq(C.freshness({ key: 'filifera', connected: true, last_sync_at: '2026-10-06T04:20:00Z' }, now).sync, 'Synced Oct 5, 9:20 PM');
  eq(C.freshness({ key: 'filifera', connected: true, last_sync_at: '2026-10-08T17:20:00Z', label_csv_at: '2026-10-08T09:10:00Z' }, now).labels, 'Break labels from Gusto through Oct 7');
  eq(C.freshness({ key: 'slane', connected: true, last_sync_at: '2026-10-08T17:20:00Z', label_csv_at: null }, now).labels, 'Break types estimated from length');
  eq(C.freshness({ key: 'slane', connected: true, last_sync_at: '2026-10-08T13:20:00Z' }, now).stale, true, 'over 3 h is stale');
});
check('header sync indicator: oldest connected company, amber when any is stale or pending, grey when none is connected', () => {
  const now = new Date('2026-10-08T18:00:00Z');   // 11:00 AM PDT
  const fil = { key: 'filifera', connected: true, last_sync_at: '2026-10-08T17:20:00Z', label_csv_at: '2026-10-08T09:10:00Z' };
  const waf = { key: 'wafgus', connected: true, last_sync_at: '2026-10-08T16:20:00Z' };
  const off = { key: 'imperial', connected: false };
  const s = C.freshSummary([fil, waf, off], now);
  eq([s.level, s.text, s.oldest], ['ok', 'Synced 9:20 AM', 'wafgus'], 'oldest wins; a company not connected yet does not turn it amber');
  eq(s.items.map(i => i.key + ': ' + i.sync), ['filifera: Synced 10:20 AM', 'wafgus: Synced 9:20 AM', 'imperial: Not connected yet'], 'every company for the popover');
  eq(s.items[0].labels, 'Break labels from Gusto through Oct 7');
  eq(C.freshSummary([fil, { key: 'slane', connected: true, last_sync_at: '2026-10-08T13:20:00Z' }], now).level, 'stale', 'one over 3 h old');
  eq(C.freshSummary([fil, { key: 'slane', connected: true }], now).level, 'stale', 'one waiting for its first sync');
  eq([C.freshSummary([off], now).level, C.freshSummary([off], now).text], ['off', 'Not connected yet']);
  eq(C.freshSummary([{ key: 'slane', connected: true }], now).text, 'First sync pending');
  eq(C.freshSummary([], now).items.length, 0);
});

// ---------------------------------------------------------------------------------------------
// 8. CSV
// ---------------------------------------------------------------------------------------------
function parseCsv(text) {        // RFC 4180, for checking our own output round-trips
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
check('CSV header is exactly the spec column list', () => {
  const head = C.buildCsv([]).split('\r\n')[0];
  eq(head, 'Date,Company,Department,Employee,Job,First in,Last out,Paid break min,Unpaid break min,Hours worked,Regular,OT,DT,OT source,Break labels,Flags');
  eq(C.csvFilename('2026-09-26', '2026-10-09'), 'timesheets-2026-09-26-to-2026-10-09.csv');
});
check('CSV quoting: commas, quotes, newlines; formula guard; CRLF lines', () => {
  eq(C.csvCell('Smith, Jr. "Bud"'), '"Smith, Jr. ""Bud"""');
  eq(C.csvCell('Trim\nLead'), '"Trim\nLead"');
  eq(C.csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  eq(C.csvCell('+1'), "'+1"); eq(C.csvCell('@x'), "'@x"); eq(C.csvCell(12), '12'); eq(C.csvCell(null), '');
  const r = row({ company: 'filifera', uuid: 'q1', name: 'Smith, Jr. "Bud"', dept: 'Trim, Night', job: 'Line 1\nLine 2', date: '2026-10-06',
    flags: [{ code: 'few_rest', sev: 'warn', msg: '1 rest break, 2 expected for 8.00 h' }, W('type_unsure', 'info')] });
  const text = C.buildCsv([r]);
  ok(text.endsWith('\r\n') && text.split('\r\n').length === 3, 'two CRLF-terminated lines');
  const parsed = parseCsv(text);
  eq(parsed.length, 2, 'one header + one row after parsing');
  const rec = Object.fromEntries(parsed[0].map((h, i) => [h, parsed[1][i]]));
  eq(rec.Employee, 'Smith, Jr. "Bud"'); eq(rec.Department, 'Trim, Night'); eq(rec.Job, 'Line 1\nLine 2');
  eq(rec.Flags, '1 rest break, 2 expected for 8.00 h; m type_unsure');
});
check('CSV values: LA times, decimal hours, OT source, labels, open and hours-entered days', () => {
  const rows = [
    row({ company: 'slane', uuid: 'c1', name: 'Test Csv', dept: 'Harvest', date: '2026-10-06', worked: 512, paid: 20, unpaid: 31, reg: 480, ot: 32, ot_src: 'est', label_src: 'rule' }),
    row({ company: 'wafgus', uuid: 'c2', name: 'Test Open', dept: 'Operations', date: '2026-10-06', worked: 0, reg: null, open: true, extra: { last_out: null, ot_src: null, reg_min: null, ot_min: null, dt_min: null, label_src: 'none' } }),
    row({ company: 'imperial', uuid: 'c3', name: 'Test Entered', dept: '', date: '2026-10-05', worked: 360, paid: 0, unpaid: 0, hours_only: true,
      extra: { shifts: [{ id: 's', in: '2026-10-05T15:00:00Z', out: '2026-10-06T06:59:59Z', hours_only: true, breaks: [] }], label_src: 'none' } }),
  ];
  const p = parseCsv(C.buildCsv(rows, { companyName: k => ({ slane: 'Slane', wafgus: 'Waf & Gus', imperial: 'Imperial' }[k]) }));
  const H = p[0], rec = i => Object.fromEntries(H.map((h, j) => [h, p[i][j]]));
  const a = rec(2), b = rec(3), c = rec(1);         // sorted by date, then company order
  eq([c.Date, a.Date, b.Date], ['2026-10-05', '2026-10-06', '2026-10-06'], 'date sort');
  eq([a.Company, a['First in'], a['Last out'], a['Hours worked'], a.Regular, a.OT, a.DT, a['OT source'], a['Break labels'], a['Paid break min'], a['Unpaid break min']],
     ['Slane', '7:02 AM', '3:30 PM', '8.53', '8.00', '0.53', '0.00', 'Estimated', 'Estimated from length', '20', '31']);
  eq([b.Company, b['Last out'], b['Hours worked'], b.Regular, b['OT source']], ['Waf & Gus', 'clocked in', '0.00', '', '']);
  eq([c.Department, c['First in'], c['Last out'], c['Hours worked']], ['No department', 'hours entered', '', '6.00']);
});

// ---------------------------------------------------------------------------------------------
// 9. HTML escaping
// ---------------------------------------------------------------------------------------------
check('esc() and h`` escape every data value, once', () => {
  eq(C.esc(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  const evil = '"><img src=x onerror=alert(1)>';
  const out = C.h`<td title="${evil}">${evil}</td>`;
  ok(out instanceof C.SafeHTML, 'h returns SafeHTML');
  eq(out.html, '<td title="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">&quot;&gt;&lt;img src=x onerror=alert(1)&gt;</td>');
  eq(C.h`<p>${C.h`<b>${'a&b'}</b>`}</p>`.html, '<p><b>a&amp;b</b></p>', 'nested h`` is not double-escaped');
  eq(C.h`<ul>${['<1>', C.h`<li>2</li>`]}</ul>`.html, '<ul>&lt;1&gt;<li>2</li></ul>', 'arrays');
  eq(C.h`${null}${undefined}${false}${0}`.html, '0', 'null/undefined/false render nothing, 0 renders');
  eq(C.h`<i>${{ html: '<b>' }}</i>`.html, '<i>[object Object]</i>', 'look-alike objects are not trusted');
});

// ---------------------------------------------------------------------------------------------
// 10. demo data: synthetic, complete, and shaped like ts_days
// ---------------------------------------------------------------------------------------------
const NOW = '2026-10-08T18:30:00Z';      // Thu 11:30 AM PDT
const demo = D.build(NOW);
const DEMO_VIEW_LABELS = ['Trim Crew', 'Grow Team', 'Ambassadors', 'Office and Drivers', 'Packing and Distro', 'Deleaf Crew'];   // made-up crews, no person's name
const DEMO_CA_VIEWS = 4;   // the first four are California crews; the last is the New York one
const DAY_COLS = ['id', 'company', 'region', 'employee_uuid', 'employee_name', 'department', 'job_title', 'work_date', 'first_in', 'last_out',
  'shifts', 'span_min', 'worked_min', 'paid_break_min', 'unpaid_break_min', 'reg_min', 'ot_min', 'dt_min', 'ot_src', 'label_src',
  'gusto_total_min', 'approval', 'note', 'flags', 'open', 'hours_only', 'synced_at'];
check('demo names: every row and person is on the synthetic list, and the list is obviously made up', () => {
  const NAMES = [...D.NAMES];
  ok(NAMES.length >= 30 && new Set(NAMES).size === NAMES.length, 'need 30+ unique names');
  ok(NAMES.every(n => /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(n)), 'names are "First Last"');
  const set = new Set(NAMES);
  const strays = [...new Set(demo.rows.map(r => r.employee_name).concat(demo.people.map(p => p.name)))].filter(n => !set.has(n));
  ok(!strays.length, 'names not on the list: ' + J(strays));
  ok(demo.access.every(a => /@wizardtrees\.com$/.test(a.email) && !/gianni|kelsey|scott/i.test(a.email)), 'demo sign-ins are made up');
  ok(demo.rows.every(r => /^demo-/.test(r.employee_uuid)), 'demo uuids are demo-*');
});
check('demo names do not match anyone in the local Gusto exports (if present; names never printed)', () => {
  const dir = path.join(os.homedir(), 'gusto-sync');
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => /^latest-.*\.csv$/.test(f)); } catch { /* not on this machine */ }
  if (!files.length) { console.log('          (skipped: no ~/gusto-sync/latest-*.csv here)'); return true; }
  const key = s => s.toLowerCase().split(/[\s,]+/).filter(Boolean).sort().join(' ');
  const real = new Set(), realLast = new Set();
  for (const f of files) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of t.matchAll(/Hours for ([^,\r\n"]+),\s*([^"\r\n]+)/g)) { real.add(key(m[1] + ' ' + m[2])); realLast.add(m[1].trim().toLowerCase()); }
  }
  const hits = D.NAMES.filter(n => real.has(key(n)) || realLast.has(n.split(' ')[1].toLowerCase()));
  console.log(`          (compared ${D.NAMES.length} demo names with ${real.size} names in ${files.length} local export(s))`);
  ok(!hits.length, 'demo names that collide with a real export: ' + J(hits));
  // and no real first or last name (4+ letters, as a capitalised word) anywhere in the page source
  const words = new Set();
  for (const f of files) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of t.matchAll(/Hours for ([^,\r\n"]+),\s*([^"\r\n]+)/g)) for (const w of (m[1] + ' ' + m[2]).trim().split(/\s+/)) if (/^[A-Z][A-Za-z'-]{3,}$/.test(w)) words.add(w);
  }
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const inSrc = [...words].filter(w => new RegExp('(^|[^A-Za-z])' + reEsc(w) + '(?![A-Za-z])').test(src));
  ok(!inSrc.length, inSrc.length + ' real name word(s) from the local exports appear in the page (not printed here; search the page for them)');
});
check('no names in the page except the synthetic demo list (string literals shaped like a name are roster entries)', () => {
  const demoSrc = block('ts-demo');
  // 'Claude Claude' is Gusto's name for the sign-in the browser task writes notes as (the demo's app notes), not a person
  const allowed = new Set(D.ROSTER.flatMap(r => r.filter(x => typeof x === 'string')).concat(DEMO_VIEW_LABELS, ['Claude Claude']));
  const lits = [...demoSrc.matchAll(/'([A-Z][a-z]+(?: [A-Z][a-z]+)+)'/g)].map(m => m[1]);
  const strays = [...new Set(lits.filter(s => !allowed.has(s)))];
  ok(lits.length > 30 && !strays.length, 'name-like literals in ts-demo that are not on the roster: ' + J(strays));
  const rest = src.replace(demoSrc, '');
  const leaked = D.NAMES.filter(n => rest.includes(n) || rest.includes(n.split(' ')[1]));
  ok(!leaked.length, 'demo names used outside the demo block: ' + J(leaked));
  ok(!/'[A-Z][a-z]+ View'|"[A-Z][a-z]+ View"|>[A-Z][a-z]+ View</.test(src), 'a hard-coded "<Name> View" label; saved views come from the database');
});
check('demo covers all four CA companies and Wizard Trees NY, several departments, every flag, both label sources, open + hours-entered days, OT est + Gusto', () => {
  eq([...new Set(demo.rows.map(r => r.company))].sort(), ['filifera', 'imperial', 'slane', 'wafgus', 'wtny']);
  ok(new Set(demo.rows.map(r => r.company + '/' + r.department)).size >= 8, 'want 8+ departments');
  ok(demo.rows.some(r => r.department === 'No department'), 'a No department row');
  const codes = new Set(demo.rows.flatMap(r => r.flags.map(f => f.code)));
  // other_zone is the producer's verdict on a person over all their days (personAway): the demo has no one out of state
  const missing = ROW_FLAGS.filter(c => !codes.has(c) && c !== 'other_zone');
  ok(!missing.length, 'flags never shown: ' + J(missing));
  const ls = new Set(demo.rows.map(r => r.label_src));
  ok(ls.has('gusto') && ls.has('rule') && ls.has('mixed'), 'label sources ' + J([...ls]));
  ok(demo.rows.some(r => r.open && r.work_date < demo.today), 'an open shift from a previous day');
  ok(demo.rows.some(r => r.hours_only), 'an hours-entered day');
  ok(demo.rows.some(r => r.ot_src === 'est' && r.ot_min > 0) && demo.rows.some(r => r.ot_src === 'gusto' && r.ot_min > 0), 'OT est and Gusto');
  ok(demo.rows.some(r => r.dt_min > 0), 'some double time');
  ok(demo.rows.some(r => r.note && /[",]/.test(r.note)), 'a note with quotes/commas');
  ok(demo.rows.some(r => r.shifts.length > 1), 'a split shift');
});
check('demo flags show up on any weekday it is opened (scenarios follow "now")', () => {
  for (let i = 0; i < 7; i++) {
    const d = D.build(Date.parse(NOW) + i * 86400000);
    const codes = new Set(d.rows.flatMap(r => r.flags.map(f => f.code)));
    const missing = ROW_FLAGS.filter(c => !codes.has(c) && c !== 'other_zone');   // the producer's, per person (see above)
    ok(!missing.length, d.today + ' missing ' + J(missing));
  }
  ok(D.build('2026-10-08T09:00:00Z').rows.length > 0, '2 AM build works');
});
check('demo rows have exactly the ts_days shape, shifts and breaks shapes', () => {
  for (const r of demo.rows) {
    eq(Object.keys(r).sort(), [...DAY_COLS].sort(), 'columns of ' + r.id);
    ok(r.id === r.company + ':' + r.employee_uuid + ':' + r.work_date, 'id ' + r.id);
    ok(['gusto', 'rule', 'mixed', 'none'].includes(r.label_src), 'label_src');
    ok(r.ot_src == null || r.ot_src === 'gusto' || r.ot_src === 'est', 'ot_src');
    for (const f of r.flags) ok(ROW_FLAGS.includes(f.code) && (f.sev === 'warn' || f.sev === 'info') && f.msg, 'flag ' + J(f));
    for (const s of r.shifts) {
      // notes: only on a shift that has some (the sync leaves the key out otherwise), shaped like the sync writes them; job:
      // only once it is known (section 19 checks its shape); place: only on the deleaf crew's (section 20 checks its shape)
      eq(Object.keys(s).filter(k => k !== 'notes' && k !== 'job' && k !== 'place').sort(), ['breaks', 'hours_only', 'id', 'in', 'out', 'span_min', 'worked_min'], 'shift keys');
      if ('notes' in s) {
        ok(Array.isArray(s.notes) && s.notes.length, 'notes on ' + s.id + ' are a list with something in it');
        for (const n of s.notes) {
          eq(Object.keys(n).sort(), ['app', 'at', 'author', 'by', 'kind', 'src', 'text'], 'note keys');
          ok(['note', 'edit', 'other'].includes(n.kind) && ['csv', 'gusto'].includes(n.src) && typeof n.app === 'boolean', 'note ' + J(n));
          ok(n.app ? /@wizardtrees\.com$/.test(n.by) && n.kind !== 'other' : n.by === null && n.kind === 'other', 'app notes carry their manager: ' + J(n));
          // the morning export has no times; Gusto's read has them, except on claude@'s lines (no one line owns its time)
          ok(n.at === null ? (n.src === 'csv' || (n.app && n.src === 'gusto')) : !isNaN(Date.parse(n.at)) && n.src === 'gusto' && !n.app, 'the morning export has no times');
        }
      }
      for (const b of s.breaks) {
        eq(Object.keys(b).sort(), ['end', 'kind', 'min', 'open', 'paid', 'src', 'start'], 'break keys');
        ok((b.kind === 'rest' || b.kind === 'meal') && b.paid === (b.kind === 'rest') && (b.src === 'gusto' || b.src === 'rule'), 'break ' + J(b));
        if (b.src === 'rule') ok(b.kind === (b.min <= 20 ? 'rest' : 'meal'), 'length rule ' + J(b));
      }
    }
  }
});
check('demo arithmetic holds: worked = span - unpaid, break totals, OT split, Gusto labels only before the CSV day', () => {
  for (const r of demo.rows) {
    const closed = r.shifts.filter(s => s.out && !s.hours_only);
    for (const s of closed) eq(s.worked_min, s.span_min - s.breaks.filter(b => !b.paid).reduce((a, b) => a + b.min, 0), 'shift ' + s.id);
    eq(r.worked_min, r.shifts.reduce((a, s) => a + s.worked_min, 0), 'day worked ' + r.id);
    eq(r.paid_break_min, r.shifts.flatMap(s => s.breaks).filter(b => b.paid).reduce((a, b) => a + b.min, 0), 'paid ' + r.id);
    eq(r.unpaid_break_min, r.shifts.flatMap(s => s.breaks).filter(b => !b.paid).reduce((a, b) => a + b.min, 0), 'unpaid ' + r.id);
    if (r.reg_min != null) eq(r.reg_min + r.ot_min + r.dt_min, r.worked_min, 'reg+ot+dt ' + r.id);
    if (r.flags.some(f => f.code === 'gusto_mismatch')) ok(Math.abs(r.gusto_total_min - r.worked_min) > 1, 'mismatch is real');
    const rToday = demo.todays[r.region];   // each row's own region clock (New York's day starts first)
    if (r.work_date >= rToday) ok(r.shifts.every(s => s.breaks.every(b => b.src === 'rule')), 'today has no Gusto labels yet');
    ok(r.work_date <= rToday, 'no future rows');
  }
});
check('demo views: 5 made-up California crews and 1 New York crew over demo people only, valid ids, each with days this pay period', () => {
  const vs = C.normViews(demo.views);
  eq(vs.length, 6, 'views');
  eq(vs.map(v => v.label), DEMO_VIEW_LABELS, 'labels (in order)');
  eq(vs.map(v => C.viewRegions(v).join('+')), ['CA', 'CA', 'CA', 'CA', 'NY', 'CA'], 'regions');
  ok(vs.every(v => C.VIEW_ID_RE.test(v.id)) && new Set(vs.map(v => v.id)).size === vs.length, 'ids');
  const ppl = new Set(demo.people.map(p => p.company + ':' + p.employee_uuid));
  const depts = new Set(demo.people.map(p => p.company + ':' + p.department));
  for (const v of vs) {
    eq(v.members.length, demo.views.find(x => x.id === v.id).members.length, v.id + ' members all valid');
    for (const m of v.members) ok(m.employee_uuid ? ppl.has(m.company + ':' + m.employee_uuid) && /^demo-/.test(m.employee_uuid) : depts.has(m.company + ':' + m.department), v.id + ' member ' + J(m));
    ok(C.filterRows(demo.rows, Object.assign({ view: v }, C.presetRange('period', demo.today))).length > 0, v.id + ' has days this period');
  }
  ok(vs.some(v => v.members.some(m => m.department)) && vs.some(v => v.members.some(m => m.employee_uuid)), 'whole departments and picked people');
});
check('demo views run through the flat pipeline: every row once, totals agree, A-Z, days in order', () => {
  const p = C.presetRange('period', demo.today);
  for (const v of C.normViews(demo.views)) {
    const rows = C.filterRows(demo.rows, Object.assign({ view: v }, p));
    const day = C.flatByDay(rows), emp = C.flatByPerson(rows);
    eq(day.reduce((a, d) => a + d.rows.length, 0), rows.length, v.id + ' by day');
    eq(emp.reduce((a, e) => a + e.rows.length, 0), rows.length, v.id + ' by person');
    eq(emp.reduce((a, e) => a + e.totals.worked_min, 0), C.totals(rows).worked_min, v.id + ' hours');
    eq(emp.length, new Set(rows.map(r => r.employee_name)).size, v.id + ' one card per name');
    const names = emp.map(e => C.personKey(e.name));
    eq(names, names.slice().sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })), v.id + ' A-Z');
    for (const d of day) { const n = d.rows.map(r => C.personKey(r.employee_name)); eq(n, n.slice().sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })), v.id + ' ' + d.date + ' A-Z'); }
    for (const e of emp) ok(e.rows.every((r, i) => !i || e.rows[i - 1].work_date <= r.work_date), v.id + ' ' + e.name + ' days in order');
  }
});
check('demo runs through the page pipeline (filter, both groupings, CSV) and totals agree', () => {
  const t = C.totals(demo.rows);
  const day = C.groupByDay(demo.rows), emp = C.groupByEmployee(demo.rows);
  eq(day.reduce((a, d) => a + d.totals.worked_min, 0), t.worked_min);
  eq(emp.reduce((a, c) => a + c.departments.reduce((b, d) => b + d.employees.reduce((x, e) => x + e.totals.worked_min, 0), 0), 0), t.worked_min);
  eq(emp.reduce((a, c) => a + c.departments.reduce((b, d) => b + d.employees.length, 0), 0), t.people, 'one card per person');
  eq(parseCsv(C.buildCsv(demo.rows)).length - 1, demo.rows.length, 'one CSV line per employee-day');
  const p = C.presetRange('period', demo.today);
  ok(C.filterRows(demo.rows, p).length > 0 && C.filterRows(demo.rows, C.presetRange('lastperiod', demo.today)).length > 0, 'presets have data');
});

check('demo sign-ins: a one-view manager, a two-view manager, a view plus a grant, grants only; views exist; previews see exactly their people', () => {
  const ids = new Set(demo.views.map(v => v.id));
  for (const a of demo.access) ok(Array.isArray(a.views) && a.views.every(v => ids.has(v)), a.email + ' views');
  const by = e => demo.access.find(a => a.email.startsWith(e + '@'));
  eq(by('trim.lead').views.length, 1); eq(by('field.lead').views.length, 2);
  ok(by('grow.manager').views.length && by('grow.manager').grants.length, 'view + grant');
  ok(!by('ops.manager').views.length && by('ops.manager').grants.length, 'grants only');
  const known = C.normViews(demo.views);
  const as = e => { const a = by(e); return Object.assign({}, a, { views: C.viewsFor(a.views, known) }); };
  const key = r => r.id;
  eq(C.filterRows(demo.rows, { viewer: as('trim.lead') }).map(key), C.filterRows(demo.rows, { view: known.find(v => v.id === 'trim-crew') }).map(key), 'one view = exactly that view');
  const grow = C.filterRows(demo.rows, { viewer: as('grow.manager') });
  const want = demo.rows.filter(r => C.viewHas(known.find(v => v.id === 'grow-team'), r.company, r.employee_uuid, r.department) || (r.company === 'imperial' && r.department === 'Distribution'));
  eq(grow.map(key).sort(), want.map(key).sort(), 'view + grant = the union');
  eq(C.filterRows(demo.rows, { viewer: as('ba.coordinator') }).length, 0, 'turned off');
});

// ---------------------------------------------------------------------------------------------
// 11. phones: cards instead of tables at 700px and below (and on a touch screen up to 999px wide or held
//     sideways); print stays tables
// ---------------------------------------------------------------------------------------------
const PHONE_CSS = '(max-width:700px),(pointer:coarse) and (max-width:999px),(pointer:coarse) and (max-height:500px)';
const brk = (s, e, kind, src, extra) => Object.assign({ start: '2026-10-06T' + s + ':00-07:00', end: e ? '2026-10-06T' + e + ':00-07:00' : null,
  min: e ? (+e.slice(0, 2) * 60 + +e.slice(3)) - (+s.slice(0, 2) * 60 + +s.slice(3)) : 0, kind, paid: kind === 'rest', src: src || 'gusto', open: !e }, extra || {});
const shift = (i, o, breaks, extra) => Object.assign({ id: 's' + i, in: '2026-10-06T' + i + ':00-07:00', out: o ? '2026-10-06T' + o + ':00-07:00' : null, span_min: 0, worked_min: 0, hours_only: false, breaks: breaks || [] }, extra || {});
check('card lines: "Mon 9/28", clock times per shift, open and hours-entered days', () => {
  eq(C.fmtDayShort('2026-09-28'), 'Mon 9/28'); eq(C.fmtDayShort('2026-12-05'), 'Sat 12/5'); eq(C.fmtDayShort('bad'), '');
  eq(C.shiftsText({ shifts: [shift('07:57', '16:20')] }), '7:57 AM - 4:20 PM');
  eq(C.shiftsText({ shifts: [shift('10:00', '13:30'), shift('14:15', '18:00')] }), '10:00 AM - 1:30 PM, 2:15 PM - 6:00 PM');
  eq(C.shiftsText({ shifts: [shift('06:31', null)] }), '6:31 AM - clocked in');
  eq(C.shiftsText({ shifts: [shift('08:00', '23:59', [], { hours_only: true })] }), 'hours entered');
  eq(C.shiftsText({ shifts: [], first_in: '2026-10-06T08:00:00-07:00', last_out: '2026-10-06T12:00:00-07:00' }), '8:00 AM - 12:00 PM', 'no shifts: first in / last out');
});
check('card lines: break summary "Meal 30m · Rest 10m, 10m", est. only for 21-24 min breaks, open breaks, time off between shifts', () => {
  const r = { shifts: [shift('07:00', '15:30', [brk('09:00', '09:10', 'rest'), brk('11:00', '11:30', 'meal'), brk('13:30', '13:40', 'rest')])] };
  eq(C.breakSummaryText(r), 'Meal 30m · Rest 10m, 10m');
  // est. only for the 21-24 min gray zone (Gianni 2026-10-09: "are all these est's necessary"); a guessed 10-min
  // rest or 30-min meal is shown plainly
  eq(C.breakSummaryText({ shifts: [shift('07:00', '15:30', [brk('09:00', '09:10', 'rest', 'rule'), brk('11:00', '11:22', 'meal', 'rule')])] }), 'Meal est. 22m · Rest 10m');
  eq(C.breakSummaryText({ shifts: [shift('07:00', '15:30', [brk('09:00', '09:10', 'rest', 'rule'), brk('11:00', '11:31', 'meal', 'rule')])] }), 'Meal 31m · Rest 10m', 'confident guesses carry no mark');
  eq(C.breakSummaryText({ shifts: [shift('07:00', '15:30', [brk('09:00', '09:10', 'rest'), brk('11:00', '11:30', 'meal'), brk('13:00', '13:22', 'meal', 'rule'), brk('14:30', '14:40', 'rest')])] }),
    'Meal 30m, 22m est. · Rest 10m, 10m', 'only the unsure break carries est., not the whole group');
  eq(C.breakSummaryText({ shifts: [shift('07:00', '15:30', [brk('09:00', '09:21', 'meal', 'rule'), brk('13:00', '13:24', 'meal', 'rule')])] }), 'Meal est. 21m, 24m', 'every meal unsure: one mark after the kind');
  ok(C.breakUnsure({ src: 'rule', end: 'x', min: 21 }) && C.breakUnsure({ src: 'rule', end: 'x', min: 24 }), 'the 21-24 min edges are unsure');
  ok(!C.breakUnsure({ src: 'rule', end: 'x', min: 20 }) && !C.breakUnsure({ src: 'rule', end: 'x', min: 25 }), '20 and 25 are confident');
  ok(!C.breakUnsure({ src: 'gusto', end: 'x', min: 22 }), 'a Gusto label is never unsure');
  ok(!/est = b\.src !== 'gusto'/.test(appFn('breakChip')), 'the desktop chip marks every guessed break again');
  const bl = appFn('breaksLine');
  ok(/g\.allEst \? est : ''/.test(bl) && /!g\.allEst && g\.ests\[i\] \? est : ''/.test(bl), 'the card line marks est. per kind or per break, like breakSummaryText');
  ok(/sepd\(parts, ' ·\\u00a0'\)/.test(bl), 'the " · " separator sticks to the item after it (no dot left at a line end)');
  eq(C.breakSummaryText({ shifts: [shift('07:00', '15:30', [brk('11:00', null, 'meal')])] }), 'Meal open');
  eq(C.breakSummaryText({ shifts: [shift('10:00', '13:30', [brk('11:00', '11:10', 'rest')]), shift('14:15', '18:00')] }), 'Rest 10m · Off 45m');
  eq(C.breakSummaryText({ shifts: [shift('09:00', '11:00')] }), 'No breaks');
  eq(C.breakSummaryText({ hours_only: true, shifts: [shift('08:00', '23:59', [], { hours_only: true })] }), '', 'hours entered: nothing to say');
  eq(C.breakSummary(r).groups.map(g => g.kind), ['meal', 'rest']);
});
check('phone header pieces: the dropdown face drops the year this year; the sync button has a short form; the flat popover has one labels line', () => {
  eq(C.fmtRangeShort('2026-09-26', '2026-10-09', '2026-10-08'), 'Sep 26 - Oct 9');
  eq(C.fmtRangeShort('2025-12-27', '2026-01-09', '2026-01-02'), 'Dec 27, 2025 - Jan 9, 2026', 'across a year end keeps the years');
  eq(C.fmtRangeShort('2026-10-06', '2026-10-06', '2026-10-08'), 'Oct 6');
  eq(C.PRESETS.map(p => p.short), ['This period', 'Last period', 'This week', 'Last week', 'Custom']);
  const now = new Date('2026-10-08T18:00:00Z');
  const fil = { key: 'filifera', connected: true, last_sync_at: '2026-10-08T17:20:00Z', label_csv_at: '2026-10-08T09:10:00Z' };
  const waf = { key: 'wafgus', connected: true, last_sync_at: '2026-10-08T16:20:00Z', label_csv_at: '2026-10-08T09:10:00Z' };
  eq([C.freshSummary([fil, waf], now).short, C.freshSummary([fil, waf], now).bare, C.freshSummary([fil, waf], now).labels], ['Synced 9:20', '9:20', 'Break labels from Gusto through Oct 7'], 'the phone pill says it is a sync time');
  eq(C.freshSummary([fil, { key: 'slane', connected: true, last_sync_at: '2026-10-08T17:20:00Z' }], now).labels, 'Some break types estimated from length');
  eq([C.freshSummary([{ key: 'slane', connected: true, last_sync_at: '2026-10-07T17:20:00Z' }], now)].map(x => [x.short, x.bare])[0], ['Synced yesterday', 'Yesterday']);
  eq([C.freshSummary([{ key: 'slane', connected: true, last_sync_at: '2026-10-05T17:20:00Z' }], now)].map(x => [x.short, x.bare])[0], ['Synced Oct 5', 'Oct 5']);
  eq([C.freshSummary([{ key: 'slane', connected: false }], now)].map(x => [x.short, x.bare])[0], ['Not synced', 'Not synced']);
  eq([C.freshSummary([{ key: 'slane', connected: true }], now)].map(x => [x.short, x.bare])[0], ['Sync pending', 'Pending']);
  ok(/<span class="fr-short" id="freshShort"><\/span><span class="fr-bare" id="freshBare"><\/span>/.test(markup) && /<svg class="fr-ico"/.test(markup), 'the pill has the short form and, for the narrowest phones, a sync glyph + bare time');
  const narrowest = src.match(/@media \(max-width:360px\)\{([\s\S]*?)\n  \}/)[1];
  ok(/\.freshbtn \.fr-short\{display:none\}/.test(narrowest) && /\.freshbtn \.fr-bare\{display:inline\}/.test(narrowest) && /\.freshbtn \.fr-ico\{display:block\}/.test(narrowest), '360px and below: glyph + bare time');
  ok(!/filifera|wafgus|Filifera/.test(C.freshSummary([fil, waf], now).labels), 'the labels line names no company');
});
check('phones render cards (By Day, By Employee, flat and grouped); desktop and print keep the tables', () => {
  const rc = appFn('renderContent');
  ok(rc.includes("if (compact()) setHTML(el, lay.flat ? (S.view === 'emp' ? phoneFlatEmp(rows, crew, gm) : phoneFlatDay(rows, crew, gm)) : (S.view === 'emp' ? phoneEmp(rows, gm) : phoneDay(rows, gm)));"), 'renderContent has no phone branch');
  ok(block('ts-app').includes("const PHONE_Q = '(max-width: 700px), (pointer: coarse) and (max-width: 999px), (pointer: coarse) and (max-height: 500px)';") &&
     /const PHONE_MQ = window\.matchMedia \? window\.matchMedia\(PHONE_Q\) : null;/.test(block('ts-app')), 'cards at 700px and below, and on a touch screen up to 999px wide or 500px tall (a phone held sideways)');
  ok(src.includes('@media ' + PHONE_CSS + '{'), 'the phone CSS block opens on the same condition as PHONE_Q');
  ok(/function compact\(\) \{ return !!\(PHONE_MQ && PHONE_MQ\.matches\) && !S\.printing; \}/.test(block('ts-app')), 'printing must switch to tables');
  ok(/'beforeprint', \(\) => \{ if \(!S\.printing\) \{ S\.printing = true; render\(\); \} \}/.test(block('ts-app')) && /'afterprint'/.test(block('ts-app')), 'beforeprint / afterprint');
  for (const f of ['phoneFlatDay', 'phoneDay', 'phoneFlatEmp', 'phoneEmp', 'dayCard', 'dayLine', 'personCard', 'detailBody', 'breaksLine', 'timesLine']) {
    const s = appFn(f);
    ok(!/<table|<tr|<td/.test(s), f + ' builds a table');
  }
  for (const f of ['phoneFlatDay', 'phoneFlatEmp', 'dayCard', 'dayLine', 'personCard']) ok(!/coName|department|glab\(/.test(appFn(f)), f + ' names a company or department (flat cards never do)');
  ok(/<details class="pc/.test(appFn('dayCard')) && /<summary>/.test(appFn('dayCard')) && /detailBody\(/.test(appFn('dayCard')), 'a day card opens on a tap (details/summary) to the detail body');
  ok(/<details class="dl/.test(appFn('dayLine')), 'a By Employee day line opens on a tap');
  ok(/C\.flatByDay\(rows\)/.test(appFn('phoneFlatDay')) && /C\.flatByPerson\(rows\)/.test(appFn('phoneFlatEmp')) && /C\.groupByDay\(rows\)/.test(appFn('phoneDay')) && /C\.groupByEmployee\(rows\)/.test(appFn('phoneEmp')), 'cards reuse the TSCore groupings');
  ok(/\.dhead\{position:sticky;top:env\(safe-area-inset-top,0px\)/.test(src), 'the day header sticks (below the status bar)');
  ok(/document\.addEventListener\('toggle', e => \{[\s\S]{0,260}S\.openCards\.(add|delete)/.test(block('ts-app')), 'opened cards survive a re-render');
  const db = appFn('detailBody');
  ok(/C\.flagMsg\(f, r\.region\)/.test(db) && /notesList\(r, rowNotes\(r\)\)/.test(db) && /breaksCell\(r\)/.test(db), 'the detail body writes out flags, the notes and the break chips (phones have no tooltips)');
});
check('phone layout rules: compact header with a menu, two control rows, 40px taps, 15px text, 16px inputs, safe areas, no sideways page scroll', () => {
  const phone = src.match(new RegExp(PHONE_CSS.replace(/[()]/g, '\\$&') + '\\{([\\s\\S]*?)\\n  \\}\\n'));
  ok(phone, 'no 700px block');
  const p = phone[1];
  ok(/body\{font-size:15px\}/.test(p), 'primary text 15px');
  ok(/\.brand-name \.bn-long\{display:none\}/.test(p) && /\.brand-name \.bn-short\{display:inline\}/.test(p), 'short title "Timesheets"');
  ok(/#q\{[^}]*font-size:16px/.test(p) && /#deptIn\{[^}]*font-size:16px/.test(p) && /\.psel input\{[^}]*font-size:16px/.test(src), '16px fields (iPhone zooms into smaller ones)');
  ok(/\.chip\{min-height:40px/.test(p) && /\.vtab\{min-height:46px/.test(p) && /\.pop-item\{min-height:44px/.test(p) && /\.iconbtn\{[^}]*width:40px;height:40px/.test(src), 'tap targets');
  ok(/\.freshbtn \.fr-short\{display:inline\}/.test(p), 'the sync button keeps its dot and a short time');
  const narrow = src.match(/@media \(max-width:919\.98px\),\(pointer:coarse\) and \(max-width:999px\),\(pointer:coarse\) and \(max-height:500px\)\{([\s\S]*?)\n  \}/)[1];
  ok(/\.who,#adminBtn,#signOutBtn\{display:none\}/.test(narrow) && /#menuWrap\{display:inline-flex\}/.test(narrow), 'email, Admin and Sign out fold into the menu');
  const menu = markup.match(/<div class="pop" id="menuPop" hidden>[\s\S]*?\n {6}<\/div>/);
  ok(menu && /data-act="admin-open"/.test(menu[0]) && /data-act="signout"/.test(menu[0]) && /id="menuWho"/.test(menu[0]), 'the menu holds Admin, Sign out and who is signed in');
  ok(/<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/.test(src), 'viewport-fit=cover');
  for (const side of ['top', 'bottom', 'left', 'right']) ok(new RegExp('env\\(safe-area-inset-' + side).test(src), 'safe-area-inset-' + side);
  ok(/\.bar,\.vstrip-in,main,\.banner\{padding-left:max\(16px,env\(safe-area-inset-left,0px\)\);padding-right:max\(16px,env\(safe-area-inset-right,0px\)\)\}/.test(src), '16px side gutters, wider beside a notch');
  ok(!/\.bar\{padding:|main\{[^}]*padding:\d|\.vstrip-in\{[^}]*padding:0 16px/.test(src.replace(/@media print\{[\s\S]*$/, '')), 'a padding shorthand would undo the safe-area gutters');
  ok(/@media print\{[\s\S]*#top,\.controls,\.pop,\.loaderr,#adminPanel,#toast,#login-gate,\.a2hs,\.no-print\{display:none!important\}/.test(src), 'print hides the controls and the home-screen note');
  ok(/#q\{[^}]*min-width:76px/.test(p), 'the search box never shrinks past "Search": Flagged and More wrap below it instead');
});
check('phone cards stay readable: By Employee times wrap inside their column, the name sticks, secondary marks 13px+ at 4.5:1, nothing reads "0.00 hours" this morning', () => {
  ok(/\.dl-times \.tm,\.dl-times \.pill\{white-space:normal\}/.test(src), 'By Employee times must be able to wrap (they ran under the hours at 320px)');
  const tl = appFn('timesLine');
  ok(/\$\{tint\(p\.edIn, nbsp\(p\.in\)\)\}&nbsp;- /.test(tl) && /tint\(p\.edOut, nbsp\(p\.out\)\)/.test(tl), 'each clock time stays whole; the only break is after the dash');
  ok(/\.ec-head\{[^}]*position:sticky;top:env\(safe-area-inset-top,0px\)/.test(src) && /\.ec\{overflow:hidden;overflow:clip\}/.test(src), "a By Employee card's name sticks while its lines scroll (clip, not hidden, so it can)");
  const rule = sel => { const m = src.match(new RegExp('\\n  ' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}')); ok(m, 'no rule ' + sel); return m[1]; };
  for (const sel of ['.estm', '.tagm', '.bs-sep']) ok(/color:var\(--muted\)/.test(rule(sel)), sel + ' uses --muted (6.8:1), not --faint (3.65:1)');
  for (const [sel, min] of [['.estm', 13], ['.tagm', 13], ['.pd .brk .bk', 12]]) { const px = +(rule(sel).match(/font-size:([\d.]+)px/) || [])[1]; ok(px >= min, sel + ' is ' + px + 'px, want ' + min + '+'); }
  ok(/onClockOnly\(t\) \? '' : h`<span><b>\$\{hrs\(t\.worked_min\)\}<\/b> hours<\/span>`/.test(appFn('phoneDayHead')), 'a day with only open shifts shows who is clocked in, not 0.00 hours');
});

// ---------------------------------------------------------------------------------------------
// 12. home screen: manifest, icons, Apple tags, the one-time note, sign-in in a home-screen app
// ---------------------------------------------------------------------------------------------
const pngSize = f => {   // width, height, color type from the IHDR chunk
  const b = fs.readFileSync(path.join(ROOT, f));
  ok(b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && b.toString('latin1', 12, 16) === 'IHDR', f + ' is not a PNG');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), type: b[25] };
};
check('timesheets.webmanifest: valid JSON, the agreed names, start_url and scope, standalone, page colours, 192 + 512 icons for any and maskable', () => {
  const text = fs.readFileSync(path.join(ROOT, 'timesheets.webmanifest'), 'utf8');
  ok(!text.includes('\u2014'), 'em dash in the manifest');
  const m = JSON.parse(text);
  // scope is the page, not the whole salt-flat site: an installed Android app claims every link inside its
  // scope, and the other apps on this site must keep opening in the browser
  eq([m.name, m.short_name, m.start_url, m.scope, m.display], ['Manager Gusto Timesheets', 'Timesheets', './timesheets.html', './timesheets.html', 'standalone']);
  ok(m.id === './timesheets.html', 'id');
  const bg = src.match(/--bg:(#[0-9a-f]{6})/i)[1];
  eq([m.theme_color, m.background_color], [bg, bg], 'colours come from the page tokens');
  for (const size of ['192x192', '512x512']) for (const purpose of ['any', 'maskable'])
    ok(m.icons.some(i => i.sizes === size && i.type === 'image/png' && String(i.purpose).split(/\s+/).includes(purpose)), size + ' ' + purpose);
  for (const i of m.icons) { const n = +i.sizes.split('x')[0], s = pngSize(i.src); eq([s.w, s.h], [n, n], i.src); }
});
check('icons: 192, 512 and the 180 apple-touch icon exist at those sizes, opaque (iPhone turns transparency black)', () => {
  for (const [f, n] of [['timesheets-icon-192.png', 192], ['timesheets-icon-512.png', 512], ['timesheets-apple-touch-icon.png', 180]]) {
    const s = pngSize(f);
    eq([s.w, s.h], [n, n], f);
    ok(s.type === 2, f + ' should be RGB with no alpha (color type 2), got ' + s.type);
  }
});
check('page head: manifest, apple-touch-icon, theme-color, Apple home-screen tags, an SVG favicon', () => {
  const head = src.slice(0, src.indexOf('</head>'));
  ok(/<link rel="manifest" href="timesheets\.webmanifest">/.test(head), 'manifest link');
  ok(/<link rel="apple-touch-icon" href="timesheets-apple-touch-icon\.png">/.test(head), 'apple-touch-icon');
  ok(/<meta name="theme-color" content="#0f1115">/.test(head), 'theme-color');
  ok(/<meta name="apple-mobile-web-app-capable" content="yes">/.test(head) && /<meta name="apple-mobile-web-app-title" content="Timesheets">/.test(head) &&
     /<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">/.test(head), 'Apple tags');
  ok(/<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,[^"]+">/.test(head), 'SVG favicon');
  for (const f of ['timesheets.webmanifest', 'timesheets-apple-touch-icon.png', 'timesheets-icon-192.png']) ok(fs.existsSync(path.join(ROOT, f)), f + ' missing');
});
check('"Add to Home Screen" note: phones only, never in the home-screen app, once per browser, dismissible, in the page flow', () => {
  const f = appFn('showA2hs');
  ok(/if \(standalone\(\) \|\| INAPP\) return;/.test(f), 'never in the home-screen app, nor inside the Cultivation app');
  ok(/!phoneLike\(\) \|\| store\.get\('a2hs', ''\) === 'shown'/.test(f) && /store\.set\('a2hs', 'shown'\)/.test(f), 'once per browser, phones only, through the try/catch store');
  ok(/<div class="a2hs" id="a2hs" role="note" hidden>/.test(markup) && /data-act="a2hs-close"/.test(markup), 'dismissible');
  ok(markup.indexOf('id="a2hs"') > markup.indexOf('<main>') && markup.indexOf('id="a2hs"') < markup.indexOf('class="controls"'), 'sits in <main> above the controls, not over the data');
  ok(!/\.a2hs\{[^}]*position:(fixed|absolute)/.test(src), 'must not float over the page');
  ok(/beforeinstallprompt/.test(block('ts-app')) && /e\.prompt\(\)/.test(appFn('installApp')), "Android's install prompt behind the note's Add button");
});
check('inside the Cultivation app (?app=cult, 2026-12-03 "Use app sign-in"): its stored sign-in, never Google; no Sign out, Crew hours or Add to Home Screen there', () => {
  ok(/const INAPP = !DEMO && QS\.get\('app'\) === 'cult';/.test(src), 'only ?app=cult, never in the demo');
  const gate = appFn('initGate');
  ok(/storageKey: 'wt-cultivation-auth'/.test(gate) && /autoRefreshToken: false/.test(gate) && /if \(INAPP\) \{[\s\S]{0,300}Sign in to the Cultivation app to see timesheets here\.[\s\S]{0,90}return;\s*\}\s*showGISButton\(\);/.test(gate),
    "the Cultivation app's stored session; no Google button there; that page keeps the session fresh");
  ok(/if \(INAPP\) return;   \/\/ the Cultivation app's sign-in: signing out happens there/.test(appFn('signOut')), 'never signs out the Cultivation app');
  ok(/const sameSiteTop = \(\) => \{ try \{ return window\.top === window \|\| window\.top\.location\.origin === location\.origin; \} catch \(e\) \{ return false; \} \};/.test(src)
     && /if \(INAPP && !sameSiteTop\(\)\) \{/.test(gate) && gate.indexOf('if (INAPP && !sameSiteTop())') < gate.indexOf('sb = window.supabase.createClient('), "never on that sign-in inside another site's page");
  ok(/\$\('signOutBtn'\)\.hidden = DEMO \|\| INAPP;/.test(src) && /\$\('menuSignOut'\)\.hidden = DEMO \|\| INAPP;/.test(src) && /if \(!INAPP\) showHoursLink\(\);/.test(src),
    'no Sign out or Crew hours (Google only) inside it');
  ok(/if \(INAPP\) \{   \/\/ inside the Cultivation app: its sign-in, which this page can't change/.test(appFn('showNoView')), 'a sign-in without timesheets is told to ask Gianni, with no Sign out');
  ok(/if \(!INAPP\) \{ const \{ data: \{ session \} \} = await sb\.auth\.getSession\(\); if \(session && !googleSession\(session\)\) \{ showNoView\(null\); return; \} \}/.test(appFn('openApp'))
     && /return \(p\.amr \|\| \[\]\)\.some\(a => a && a\.method === 'oauth'\);/.test(src), 'outside it, only a Google sign-in opens the page, as before');
  ok(/if \(INAPP \|\| !l\.period \|\|/.test(appFn('crewFix')) && /const open = !INAPP && \(NG\.me\.can_enter \|\| NG\.me\.can_approve\)/.test(src), 'no Crew hours Fix or Open Crew hours inside it (Crew hours stays Google-only)');
});
check('sign-in in a home-screen app: an "open in Safari" hint when Google sign-in fails or stalls; the GSI button fits a 320px phone', () => {
  ok(/<div class="login-standalone" id="login-standalone" hidden>[^<]*<a id="login-safari"[^>]*target="_blank"[^>]*>open timesheets in Safari<\/a>/.test(markup), 'hint markup');
  ok(/if \(!standalone\(\)\) return;/.test(appFn('safariHint')), 'only in a home-screen app');
  ok(/and use it there for now\.<span id="login-sa-note"> Signing in to Safari does not sign in this icon\.<\/span><\/div>/.test(markup), 'the hint must not suggest a Safari sign-in carries over to the icon (iPhone keeps them apart)');
  ok(/if \(!isIOS\(\)\) \{ \$\('login-safari'\)\.textContent = 'open timesheets in your browser'; \$\('login-sa-note'\)\.hidden = true; \}/.test(appFn('safariHint')), 'not "Safari" off an iPhone');
  const gis = appFn('showGISButton');
  ok(/click_listener: \(\) => watchSignInStall\(\d+\)/.test(gis) && /safariHint\(true\)/.test(gis), 'a tap that brings no sign-in, or a script that never loads, shows it');
  ok(/Math\.min\(260, \$\('gsi-button'\)\.clientWidth \|\| 260\)/.test(gis), 'button width follows the box');
});

// ---------------------------------------------------------------------------------------------
// 13. New York (Wizard Trees NY, company wtny): its own region tab, Eastern clock times, weekly-only
//     overtime, its own break rule. California must read exactly as before.
// ---------------------------------------------------------------------------------------------
const NYR = o => row(Object.assign({ company: 'wtny', dept: 'Distro Hourly' }, o, { extra: Object.assign({ region: 'NY' }, o.extra || {}) }));
check('regions: California (Pacific) and New York (Eastern); wtny is New York, every CA company is Pacific', () => {
  eq(C.REGIONS.map(g => [g.key, g.label, g.tz]), [['CA', 'California', 'America/Los_Angeles'], ['NY', 'New York', 'America/New_York']]);
  eq(C.REGIONS.find(g => g.key === 'NY').companies, ['wtny']);
  eq(C.COMPANY_TZ, { filifera: 'America/Los_Angeles', slane: 'America/Los_Angeles', wafgus: 'America/Los_Angeles', imperial: 'America/Los_Angeles', wtny: 'America/New_York' });
  eq(['filifera', 'wtny', 'nobody'].map(k => C.regionOfCompany(k)), ['CA', 'NY', 'CA'], 'unknown companies are California');
  eq(C.regionOfCompany('newco', [{ key: 'newco', region: 'NY' }]), 'NY', 'a ts_companies row says where a new company is');
  eq(C.rowTz({ company: 'wtny' }), 'America/New_York');
  eq(C.rowTz({ company: 'slane', region: 'CA' }), 'America/Los_Angeles');
  eq(C.rowTz({ company: 'newco', region: 'NY' }), 'America/New_York', 'unknown company: its region\'s zone');
  eq(C.rowTz({}), 'America/Los_Angeles');
  eq(C.COMPANY_NAMES.wtny, 'Wizard Trees NY');
  eq(C.normRow({ id: 'x', company: 'wtny', employee_uuid: 'n', work_date: '2026-10-06' }).region, 'NY', 'a row without a region takes its company\'s');
  eq(C.normRow({ id: 'x', company: 'filifera', employee_uuid: 'n', work_date: '2026-10-06' }).region, 'CA');
});
check('per-row clock: an 8:00 AM Eastern punch shows 8:00 AM on a New York row, and the same instant 5:00 AM on a California row', () => {
  const inET = '2026-10-06T08:00:00-04:00', outET = '2026-10-06T16:30:00-04:00';
  const ny = NYR({ uuid: 'n1', name: 'Test Nyla', date: '2026-10-06', extra: { first_in: inET, last_out: outET, shifts: [{ id: 's', in: inET, out: outET, span_min: 510, worked_min: 480, hours_only: false, breaks: [] }] } });
  const ca = row({ company: 'filifera', uuid: 'c1', name: 'Test Cali', dept: 'Trim', date: '2026-10-06', extra: { first_in: inET, last_out: outET, shifts: [{ id: 's', in: inET, out: outET, span_min: 510, worked_min: 480, hours_only: false, breaks: [] }] } });
  eq(C.fmtTime(inET, C.rowTz(ny)), '8:00 AM'); eq(C.fmtTime(inET, C.rowTz(ca)), '5:00 AM');
  eq(C.fmtTime(inET), '5:00 AM', 'no zone given: Los Angeles, as before');
  eq(C.shiftsText(ny), '8:00 AM - 4:30 PM'); eq(C.shiftsText(ca), '5:00 AM - 1:30 PM');
  eq(C.fmtClock('2026-10-06T13:04:00-04:00', 'America/New_York'), '1:04');
  eq(C.fmtTime('2026-12-01T13:05:00Z', 'America/New_York'), '8:05 AM', 'winter, EST');
  const p = parseCsv(C.buildCsv([ca, ny], { companyName: k => C.COMPANY_NAMES[k] }));
  eq(p.slice(1).map(c => [c[1], c[5], c[6]]), [['Filifera', '5:00 AM', '1:30 PM'], ['Wizard Trees NY', '8:00 AM', '4:30 PM']], 'CSV First in / Last out per row');
});
check('a late-evening Eastern shift stays on its New York date; "today" turns over at New York midnight', () => {
  eq(C.zDate('2026-10-08T03:30:00Z', 'America/New_York'), '2026-10-07', '11:30 PM EDT is still the 7th');
  eq(C.fmtTime('2026-10-08T03:30:00Z', 'America/New_York'), '11:30 PM');
  eq(C.todayIn('America/New_York', new Date('2026-10-08T04:30:00Z')), '2026-10-08', '12:30 AM EDT');
  eq(C.todayLA(new Date('2026-10-08T04:30:00Z')), '2026-10-07', 'still 9:30 PM in Los Angeles');
  eq(C.zIso('2026-10-06', 480, 'America/New_York'), '2026-10-06T08:00:00-04:00');
  eq(C.zIso('2026-12-01', 480, 'America/New_York'), '2026-12-01T08:00:00-05:00');
  eq(C.zIso('2026-10-06', 1439 + 59 / 60, 'America/New_York'), '2026-10-06T23:59:59-04:00');
  eq(C.zIso('2026-10-06', 632, C.TZ), C.laIso('2026-10-06', 632), 'laIso is zIso in Los Angeles');
  // an automatic 11:59:59 PM clock-out counts as midnight on the row's own clock
  eq(C.gustoMinute('2026-10-06T23:59:59-04:00', 'America/New_York') - C.gustoMinute('2026-10-06T23:00:00-04:00', 'America/New_York'), 60);
  eq(C.gustoMinute('2026-10-06T23:59:59-04:00') - C.gustoMinute('2026-10-06T23:00:00-04:00'), 59, 'in Los Angeles that instant is 8:59:59 PM, nothing special');
});
check('sync times read on the company\'s clock: "Synced 2:20 PM" for New York is 11:20 AM in California', () => {
  const now = new Date('2026-10-08T18:30:00Z');
  const ny = { key: 'wtny', region: 'NY', connected: true, last_sync_at: '2026-10-08T18:20:00Z', label_csv_at: '2026-10-08T09:10:00Z' };
  const ca = { key: 'filifera', region: 'CA', connected: true, last_sync_at: '2026-10-08T18:20:00Z', label_csv_at: '2026-10-08T09:10:00Z' };
  eq(C.freshness(ny, now).sync, 'Synced 2:20 PM'); eq(C.freshness(ca, now).sync, 'Synced 11:20 AM');
  eq(C.freshSummary([ny], now).short, 'Synced 2:20');
  eq(C.freshness(ny, now).labels, 'Break labels from Gusto through Oct 7');
  eq(C.freshness({ key: 'wtny', connected: true, last_sync_at: '2026-10-08T03:50:00Z' }, new Date('2026-10-08T05:00:00Z')).sync, 'Synced yesterday, 11:50 PM', 'yesterday on the New York calendar');
});
check('presets per region: New York periods end Fridays from 2026-03-13 (the same 14-day grid as California), worked out on its own calendar', () => {
  const NY = C.regionDef('NY');
  eq([NY.anchorEnd, C.dow(NY.anchorEnd), NY.weekStart], ['2026-03-13', 5, 6]);
  for (let d = '2026-01-01'; d <= '2027-03-31'; d = C.addDays(d, 1))
    for (const id of ['period', 'lastperiod', 'week', 'lastweek']) eq(C.presetRange(id, d, 'NY'), C.presetRange(id, d, 'CA'), id + ' ' + d);
  eq(C.presetRange('period', '2026-10-08', 'NY'), { from: '2026-09-26', to: '2026-10-09' });
  eq(C.presetRange('period', '2026-10-08'), C.presetRange('period', '2026-10-08', 'CA'), 'no region = California, as before');
  // Friday 9:30 PM in California is already Saturday in New York: the New York tab is on the next period
  const t = new Date('2026-10-10T04:30:00Z');
  eq(C.presetRange('period', C.todayLA(t), 'CA'), { from: '2026-09-26', to: '2026-10-09' });
  eq(C.presetRange('period', C.todayIn(NY.tz, t), 'NY'), { from: '2026-10-10', to: '2026-10-23' });
  // and a region with another anchor computes its own periods
  eq(C.presetRange('period', '2026-10-08', { key: 'XX', anchorEnd: '2026-10-02', weekStart: 6 }), { from: '2026-10-03', to: '2026-10-16' });
  ok(/function defaultWindow\(\) \{[\s\S]*?C\.regionsPresent\(S\.companies, \[\]\)[\s\S]*?C\.presetRange\('lastperiod', t, g\)/.test(block('ts-app')), 'the first load covers every region\'s last and current period');
});
check('break policy line per region: California unchanged, New York one short sentence', () => {
  const nm = { filifera: 'Filifera', slane: 'Slane', wafgus: 'Waf & Gus', imperial: 'Imperial' };
  eq(C.breakPolicyText(['wtny'], k => 'Wizard Trees NY', 'NY'), 'Breaks: an unpaid 30-min meal on shifts over 6 hours; breaks of 20 min or less are paid.');
  eq(C.breakPolicyText(['wtny'], null, 'NY'), 'Breaks: an unpaid 30-min meal on shifts over 6 hours; breaks of 20 min or less are paid.');
  eq(C.breakPolicyText(['filifera', 'slane', 'wafgus', 'imperial'], k => nm[k], 'CA'), C.breakPolicyText(['filifera', 'slane', 'wafgus', 'imperial'], k => nm[k]), 'CA with or without the region');
});
check('New York flags: same codes, New York words (a meal on a shift over 6 hours); the row\'s own msg always wins', () => {
  eq(C.FLAG_CODES.length, SPEC_FLAGS.length, 'no new codes');
  eq(C.flagMsg({ code: 'no_meal' }, 'NY'), 'No meal break on a shift over 6 hours');
  eq(C.flagMsg({ code: 'short_meal' }, 'NY'), 'Meal break under 30 min');
  eq(C.flagMsg({ code: 'no_meal' }, 'CA'), 'No meal break on a shift over 5 hours');
  eq(C.flagMsg({ code: 'no_meal' }), 'No meal break on a shift over 5 hours');
  eq(C.flagMsg({ code: 'no_meal', msg: 'from the producer' }, 'NY'), 'from the producer');
  eq(C.flagMsg({ code: 'break_open' }, 'NY'), 'Break never ended in Gusto', 'shared rules keep their words');
  ok(C.flagsHtml([{ code: 'no_meal', sev: 'warn' }], 'NY').html.includes('title="No meal break on a shift over 6 hours"'), 'the pill tooltip');
  ok(/C\.flagsHtml\(r\.flags, r\.region\)/.test(appFn('flagsCell')) && /flagMsg\(f, r\.region\)/.test(block('ts-core')), 'table cells and the CSV pass the row region');
});
// views over both regions (synthetic)
const NYVIEWS = C.normViews([
  { id: 'trim', label: 'Test Trim', sort: 10, members: [{ company: 'filifera', department: 'Trim' }] },
  { id: 'pack', label: 'Test Pack', sort: 20, members: [{ company: 'wtny', department: 'Distro Hourly' }] },
  { id: 'both', label: 'Test Both', sort: 30, members: [{ company: 'slane', department: 'Harvest' }, { company: 'wtny', employee_uuid: 'n2' }] },
]);
const NYMGR = (views, grants, extra) => Object.assign({ email: 'm@wizardtrees.com', active: true, is_admin: false, grants: grants || [], views: C.viewsFor(views, NYVIEWS) }, extra || {});
const ADMIN = { email: 'a@wizardtrees.com', active: true, is_admin: true, grants: [], views: [] };
check('view tabs follow the region: a view whose members are all in the other region is not shown there; Everyone is the region\'s companies', () => {
  eq(C.crewsFor(ADMIN, NYVIEWS, 'CA').list.map(c => c.id), ['trim', 'both']);
  eq(C.crewsFor(ADMIN, NYVIEWS, 'NY').list.map(c => c.id), ['pack', 'both']);
  eq(C.crewsFor(ADMIN, NYVIEWS).list.map(c => c.id), ['trim', 'both'], 'no region = California');
  eq(C.crewsFor(NYMGR(['pack']), NYVIEWS, 'NY').list.map(c => c.id), ['pack']);
  eq(C.crewsFor(NYMGR(['pack']), NYVIEWS, 'CA').list.map(c => c.id), [], 'not offered in California');
  eq(C.crewsFor(NYMGR(['trim', 'pack']), NYVIEWS, 'CA').list.map(c => c.id), ['trim']);
  eq(C.crewsFor(NYMGR(['pack'], [{ company: 'slane', department: '*' }]), NYVIEWS, 'NY').list.map(c => c.id), ['pack'], '"All my people" only where the grants reach');
  eq(C.crewsFor(NYMGR(['pack'], [{ company: 'wtny', department: 'BA Hourly' }]), NYVIEWS, 'NY').list.map(c => c.id), ['pack', C.ALL_MINE]);
  eq(C.viewRegions(NYVIEWS[2]), ['CA', 'NY']); eq(C.viewRegions({ members: [] }), ['CA']);
  const cos = [{ key: 'filifera', region: 'CA' }, { key: 'wtny', region: 'NY' }];
  eq(C.visibleCompanyKeys(ADMIN, cos, [], 'NY', []), ['wtny'], 'Everyone in New York = its companies');
  eq(C.visibleCompanyKeys(ADMIN, cos, [], 'CA', []), ['filifera']);
  const rows = [NYR({ uuid: 'n1', name: 'Test Nyla', date: '2026-10-06' }), row({ company: 'filifera', uuid: 'c1', name: 'Test Cali', dept: 'Trim', date: '2026-10-06' })];
  eq(C.filterRows(rows, { region: 'NY' }).map(r => r.company), ['wtny']);
  eq(C.filterRows(rows, { region: 'CA' }).map(r => r.company), ['filifera']);
});
check('region tabs: an admin gets New York once its company or rows exist; anyone else the regions their grants, views and rows reach', () => {
  const caCos = ['filifera', 'slane', 'wafgus', 'imperial'].map(key => ({ key, region: 'CA' }));
  const withNY = caCos.concat([{ key: 'wtny', region: 'NY' }]);
  eq(C.viewerRegions(ADMIN, caCos, []), ['CA'], 'before the wtny row: California only, exactly as today');
  eq(C.viewerRegions(ADMIN, withNY, []), ['CA', 'NY']);
  eq(C.viewerRegions(ADMIN, caCos, [NYR({ uuid: 'n1', name: 'Test Nyla', date: '2026-10-06' })]), ['CA', 'NY'], 'or once a New York row loads');
  eq(C.regionsPresent([], []), ['CA']);
  eq(C.viewerRegions(NYMGR(['pack']), withNY, []), ['NY'], 'a New York-only manager');
  eq(C.viewerRegions(NYMGR(['trim']), withNY, []), ['CA']);
  eq(C.viewerRegions(NYMGR(['trim', 'pack']), withNY, []), ['CA', 'NY']);
  eq(C.viewerRegions(NYMGR([], [{ company: 'wtny', department: '*' }]), withNY, []), ['NY'], 'a New York grant');
  eq(C.viewerRegions(NYMGR([], [{ company: 'slane', department: 'Harvest' }]), withNY, []), ['CA']);
  eq(C.viewerRegions(NYMGR([], []), withNY, [NYR({ uuid: 'n1', name: 'Test Nyla', date: '2026-10-06' })]), ['NY'], 'rows the server let through');
  eq(C.viewerRegions(NYMGR([], []), withNY, []), ['CA'], 'nothing yet: California (the "nothing shared" page)');
  eq(C.viewerRegions(NYMGR(['pack'], [], { active: false }), withNY, []), ['CA'], 'turned off');
  eq(C.pickRegion(['NY'], ['CA']), 'NY', 'a New York-only sign-in lands on New York, whatever was remembered');
  eq(C.pickRegion(['CA'], ['NY']), 'CA', 'and a California-only one on California');
  eq(C.pickRegion(['CA', 'NY'], ['', 'NY']), 'NY', 'an admin gets the region remembered in this browser');
  eq(C.pickRegion(['CA', 'NY'], ['NY', 'CA']), 'NY', 'a ?view= link\'s region comes first');
  eq(C.pickRegion(['CA', 'NY'], []), 'CA');
  eq(C.pickRegion([], []), 'CA');
});
check('full viewers ("*", "*") stay California: "*" is every CA company (the server rule), never New York', () => {
  const ALL = [{ company: '*', department: '*' }];
  const fv = NYMGR([], ALL);
  ok(C.fullViewer(fv) && C.fullViewer(fv, 'CA') && !C.fullViewer(fv, 'NY'), 'a full viewer in California only');
  const withNY = [{ key: 'filifera', region: 'CA' }, { key: 'wtny', region: 'NY' }];
  eq(C.viewerRegions(fv, withNY, []), ['CA'], 'no New York tab');
  eq(C.viewerRegions(NYMGR(['pack'], ALL), withNY, []), ['CA', 'NY'], 'unless they are also given a New York view');
  ok(!C.canView(fv, 'wtny', 'Distro Hourly', 'n1', 'NY') && !C.canView(fv, 'wtny', 'Distro Hourly', 'n1'), 'canView: "*" never reaches a New York row');
  ok(C.canView(fv, 'filifera', 'Trim', 'c1', 'CA') && C.canView(fv, 'imperial', 'Trim'), 'every California row');
  ok(!C.canView(NYMGR([], [{ company: '*', department: 'Distro Hourly' }]), 'wtny', 'Distro Hourly', 'n1', 'NY'), 'nor does a "*" company with one department');
  ok(C.canView(NYMGR([], [{ company: 'wtny', department: '*' }]), 'wtny', 'Distro Hourly', 'n1', 'NY'), 'a grant that names wtny does');
  const rows = [NYR({ uuid: 'n1', name: 'Test Nyla', date: '2026-10-06' }), row({ company: 'filifera', uuid: 'c1', name: 'Test Cali', dept: 'Trim', date: '2026-10-06' })];
  eq(C.filterRows(rows, { viewer: fv }).map(r => r.company), ['filifera']);
  eq(C.visibleCompanyKeys(fv, withNY, [], 'NY', [{ company: 'wtny', department: 'Distro Hourly', active: true }]), [], 'no New York company chips');
  eq(C.visibleCompanyKeys(NYMGR([], [{ company: '*', department: 'Distro Hourly' }]), withNY, [], 'NY', [{ company: 'wtny', department: 'Distro Hourly', active: true }]), []);
  eq(C.visibleCompanyKeys(fv, withNY, [], 'CA', []), ['filifera']);
  const c = C.crewsFor(NYMGR(['pack', 'trim'], ALL), NYVIEWS, 'NY');
  eq([c.everyone, c.list.map(x => x.id)], [false, ['pack']], 'in New York they are a manager with their New York views');
  eq(C.grantsIn(ALL, 'NY'), []); eq(C.grantsIn(ALL, 'CA'), ALL);
});
check('"All CA" plus a New York grant keeps both (the server does): normalised, described, regions, tabs and rows', () => {
  const both = [{ company: '*', department: '*' }, { company: 'wtny', department: '*' }];
  eq(C.normalizeGrants(both), both, 'the New York grant is not swallowed by "All CA"');
  eq(C.normalizeGrants([{ company: 'wtny', department: 'BA Hourly' }, { company: 'slane', department: 'Harvest' }, { company: '*', department: 'Trim' },
    { company: 'wtny', department: '*' }, { company: '*', department: '*' }]), both, 'California grants it covers go, New York ones stay (whole company wins)');
  eq(C.normalizeGrants([{ company: 'wtny', department: 'BA Hourly' }, { company: '*', department: '*' }]),
    [{ company: '*', department: '*' }, { company: 'wtny', department: 'BA Hourly' }]);
  eq(C.normalizeGrants([{ company: '*', department: '*' }, { company: 'filifera', department: '*' }]), [{ company: '*', department: '*' }], 'California only: as before');
  eq(C.describeGrants(both), 'All CA · Wizard Trees NY: all departments');
  eq(C.describeGrants([{ company: '*', department: '*' }, { company: 'wtny', department: 'Distro Hourly' }, { company: 'wtny', department: 'BA Hourly' }]),
    'All CA · Wizard Trees NY: BA Hourly, Distro Hourly');
  eq(C.describeAccess({ is_admin: false, views: [], grants: both }, NYVIEWS), 'All CA · Wizard Trees NY: all departments', 'the sign-ins list and the preview bar');
  const fv = NYMGR([], both), withNY = [{ key: 'filifera', region: 'CA' }, { key: 'wtny', region: 'NY' }];
  ok(C.fullViewer(fv, 'CA') && !C.fullViewer(fv, 'NY'), 'still the full page in California, a manager in New York');
  eq(C.viewerRegions(fv, withNY, []), ['CA', 'NY'], 'both region tabs');
  eq(C.grantsIn(both, 'NY'), [both[1]]); eq(C.grantsIn(both, 'CA'), [both[0]]);
  eq(C.crewsFor(NYMGR(['pack'], both), NYVIEWS, 'NY').list.map(c => c.id), ['pack', C.ALL_MINE], '"All my people" in New York');
  ok(C.canView(fv, 'wtny', 'Distro Hourly', 'n1', 'NY') && C.canView(fv, 'filifera', 'Trim', 'c1', 'CA'), 'rows in both regions');
  ok(/const grants = C\.normalizeGrants\(\[\.\.\.ed\.grants\]\.map\(C\.grantFromKey\)\);/.test(appFn('saveEditor')), 'Save sends the normalised grants');
});
check('demo New York: Wizard Trees NY with made-up people in Cultivation Hourly, BA Hourly and Distro Hourly, Eastern punches, a New York view and a New York-only sign-in', () => {
  const co = demo.companies.find(c => c.key === 'wtny');
  ok(co && co.region === 'NY' && co.connected && co.name === 'Wizard Trees NY', 'the demo company');
  const ny = demo.rows.filter(r => r.company === 'wtny');
  ok(ny.length > 20 && ny.every(r => r.region === 'NY'), 'New York rows');
  eq([...new Set(ny.map(r => r.department))].sort(), ['BA Hourly', 'Cultivation Hourly', 'Distro Hourly']);
  ok(ny.every(r => D.NAMES.includes(r.employee_name)), 'made-up names from the roster');
  ok(ny.every(r => r.shifts.every(s => /-0[45]:00$/.test(s.in))), 'punches carry an Eastern offset');
  ok(demo.rows.filter(r => r.region === 'CA').every(r => r.shifts.every(s => /-0[78]:00$/.test(s.in))), 'California punches stay Pacific');
  ok(ny.some(r => r.shifts.some(s => s.out && C.zMinutes(s.out, 'America/New_York') >= 23 * 60 && C.zDate(s.out, 'America/New_York') === r.work_date)), 'a late-evening Eastern shift on its own date');
  ok(ny.some(r => r.flags.some(f => f.code === 'no_meal' && f.msg === 'No meal break on a shift over 6 hours')), 'a New York no_meal');
  ok(ny.some(r => r.flags.some(f => f.code === 'short_meal')), 'a New York short_meal');
  // the producer's New York meal rule: one warning at most, and none once a 30-min meal (or 30 min off the clock) exists
  const has = (r, c) => r.flags.some(f => f.code === c);
  ok(ny.every(r => !(has(r, 'no_meal') && has(r, 'short_meal'))), 'never both no_meal and short_meal');
  ok(ny.every(r => !(has(r, 'no_meal') || has(r, 'short_meal')) || (r.worked_min > 360 &&
    !r.shifts.some(s => s.breaks.some(b => b.kind === 'meal' && !b.open && b.min >= 30)) && !C.shiftGaps(r.shifts, 'America/New_York').some(g => g.min >= 30))),
    'a meal warning only on a shift over 6 hours with no 30-min meal');
  ok(ny.every(r => !has(r, 'short_meal') || r.shifts.some(s => s.breaks.some(b => b.kind === 'meal' && !b.open))), 'short_meal only when there was a meal');
  const quick = ny.find(r => r.employee_name === 'Clementine Hobnail' && r.note === 'Quick lunch, flower room move');
  ok(quick && has(quick, 'short_meal') && !has(quick, 'no_meal'), 'the quick-lunch day: only a 25-min meal, short_meal');
  ok(ny.some(r => r.flags.some(f => f.code === 'missed_out')), 'a New York missed clock-out');
  ok(ny.every(r => !r.flags.some(f => ['late_meal', 'no_second_meal', 'few_rest', 'short_rest'].includes(f.code))), 'no California-only flags on New York rows');
  ok(ny.every(r => r.reg_min == null || (r.dt_min === 0 && r.reg_min + r.ot_min === r.worked_min)), 'no double time, reg + OT = worked');
  // weekly only: in each person's Sat-Fri week, OT starts only once 40 regular hours are used up
  const weeks = new Map();
  for (const r of ny) if (r.reg_min != null) { const k = r.employee_uuid + C.weekStart(r.work_date); if (!weeks.has(k)) weeks.set(k, []); weeks.get(k).push(r); }
  for (const [k, ds] of weeks) {
    ds.sort((a, b) => a.work_date < b.work_date ? -1 : 1);
    let reg = 0;
    for (const d of ds) { ok(!d.ot_min || reg + d.reg_min === 2400, k + ' OT before 40 h'); reg += d.reg_min; }
    ok(reg <= 2400, k + ' over 40 regular hours');
  }
  ok(ny.some(r => r.ot_min > 0 && r.worked_min <= 600), 'weekly OT on an ordinary-length day');
  ok(ny.some(r => r.worked_min > 480 && !r.ot_min), 'no daily OT over 8 hours');
  const nyView = C.normViews(demo.views).find(v => v.id === 'packing-and-distro');
  ok(nyView && C.viewInRegion(nyView, 'NY') && !C.viewInRegion(nyView, 'CA'), 'the New York view');
  const lead = demo.access.find(a => a.email === 'ny.lead@wizardtrees.com');
  const as = Object.assign({}, lead, { views: C.viewsFor(lead.views, C.normViews(demo.views)) });
  eq(C.viewerRegions(as, demo.companies, []), ['NY'], 'the New York lead lands on New York');
  ok(C.filterRows(demo.rows, { viewer: as }).every(r => r.region === 'NY') && C.filterRows(demo.rows, { viewer: as }).length > 0, 'and sees only New York people');
  eq(C.viewerRegions(demo.me, demo.companies, demo.rows), ['CA', 'NY'], 'the demo admin gets both tabs');
  const ops = demo.access.find(a => a.email.startsWith('ops.manager@'));
  eq(C.viewerRegions(Object.assign({}, ops, { views: [] }), demo.companies, []), ['CA'], 'the demo full viewer stays California');
  const late = D.build('2026-10-10T04:30:00Z');   // Friday 9:30 PM Pacific, Saturday 12:30 AM Eastern
  eq(late.todays, { CA: '2026-10-09', NY: '2026-10-10' }, 'the New York day has already turned');
  ok(late.rows.every(r => r.work_date <= late.todays[r.region]) && late.rows.some(r => r.region === 'NY' && r.work_date === '2026-10-09'), 'each region\'s rows run to its own today');
});
check('page: region tabs from the sign-in, every clock time on its row\'s zone, region-aware tips, print and admin', () => {
  const app = block('ts-app');
  const rh = appFn('renderHeader');
  ok(/const regs = regionKeys\(\);/.test(rh) && /C\.REGIONS\.filter\(r => regs\.includes\(r\.key\)\)/.test(rh) && /classList\.toggle\('single', regs\.length < 2\)/.test(rh), 'region tabs only for the regions this sign-in has');
  ok(/return C\.viewerRegions\(viewer\(\), S\.companies, rows\);/.test(appFn('regionKeys')), 'regionKeys() goes through C.viewerRegions');
  ok(/const today = \(\) => C\.todayIn\(regionDef\(\)\.tz, new Date\(\)\);/.test(app), 'today() is the active region\'s date');
  // every clock time the page itself formats names a zone
  const calls = [...app.matchAll(/C\.fmt(Time|Clock)\(([^()]*(?:\([^()]*\))?[^()]*)\)/g)].map(m => m[2]);
  ok(calls.length >= 8 && calls.every(a => /,\s*tz\s*$/.test(a)), 'a clock time formatted without its row zone: ' + J(calls.filter(a => !/,\s*tz\s*$/.test(a))));
  ok(/tz = C\.rowTz\(r\)/.test(appFn('inOutCells')) && /const tz = C\.rowTz\(r\);/.test(appFn('breaksCell')) && /C\.dayGaps\(r, tz\)/.test(appFn('breaksCell')), 'in/out and break chips on the row clock');
  ok(/r\.work_date < rowToday\(r\)/.test(appFn('inOutCells')) && /r\.work_date < rowToday\(r\)/.test(appFn('timesLine')), 'the stale clocked-in pill uses the row\'s own today');
  ok(/estMark\(otTip\(r\.region\)\)/.test(appFn('otCell')) && /New York rules: over 40 h in the Saturday to Friday workweek is OT/.test(app), 'the est. OT tip says New York rules on a New York row');
  ok(/Times are \$\{regionDef\(\)\.tzName\}\./.test(appFn('renderPrintHead')), 'print says Pacific or Eastern');
  ok(/S\.region = C\.pickRegion\(regionKeys\(\), \[linkRegion\(\), S\.viewer \? '' : store\.get\('region', ''\)\]\);/.test(appFn('startApp')), 'start: a link\'s region, else the remembered one, else the first (NY-only lands on NY)');
  ok(/C\.presetRange\('period', today\(\), regionDef\(\)\)/.test(appFn('startApp')), 'the opening pay period is on that region\'s calendar');
  ok(/if \(!pick\.fromLink\) return;\s*(\/\/[^\n]*\n\s*)?if \(!S\.viewer\) \{ store\.set\('savedView', S\.crew\); store\.set\('region', S\.region\); \}/.test(appFn('applyLinkView')),
    'a ?view= link remembers its view and its region tab (not in a preview), so a reload lands on both');
  ok(/case 'region': enterRegion\(d\.region\); break;/.test(app) && /regionRange\(\)/.test(appFn('enterRegion')) && /store\.set\('region'/.test(appFn('enterRegion')), 'a region tab moves the presets and is remembered');
  ok(/S\.region = C\.pickRegion\(regionKeys\(\), \[S\.region\]\)/.test(appFn('startPreview')) && /S\.regionBeforePreview/.test(appFn('exitPreview')), 'Preview of a New York-only sign-in opens New York; Exit preview goes back');
  const ed = appFn('editorHtml');
  ok(/const cov = allCA && co\.region === 'CA';/.test(ed), '"All CA companies" never covers New York in the grants editor');
  ok(/C\.regionsPresent\(S\.companies, \[\.\.\.S\.rows\.values\(\)\]\)/.test(appFn('adminCompanyKeys')) && /adminCompanyKeys\(\)/.test(appFn('viewEditorHtml')), 'the admin editors list every region\'s companies (only California until New York exists)');
  ok(/\.bar\.regions2 #regionTabs\{order:9;flex:1 1 100%\}/.test(src) && /\$\('topBar'\)\.classList\.toggle\('regions2', regs\.length > 1\)/.test(rh), 'on a phone two region tabs get their own row');
  ok(/if \(!regs\.includes\(S\.region\)\) \{ S\.region = regs\[0\];/.test(appFn('render')), 'render never shows a region this sign-in does not have');
});

// ---------------------------------------------------------------------------------------------
// 14. changes made on this page (ts_edits, supabase/ts-edits.sql): the window, the editor's rules
//     (mirroring ts_edit_submit), the board's overlay of waiting changes, status pills, supersede,
//     the demo flow, and the page wiring. Synthetic rows only.
// ---------------------------------------------------------------------------------------------
const EP = t => '2026-10-06T' + t + ':00-07:00';                     // a Pacific wall time on 2026-10-06
const EB = (s, e, kind, extra) => Object.assign({ start: EP(s), end: e ? EP(e) : null, min: e ? (+e.slice(0, 2) * 60 + +e.slice(3)) - (+s.slice(0, 2) * 60 + +s.slice(3)) : 0,
  kind, paid: kind === 'rest', src: 'gusto', open: !e }, extra || {});
const ES = (id, i, o, breaks) => {
  const span = o ? (+o.slice(0, 2) * 60 + +o.slice(3)) - (+i.slice(0, 2) * 60 + +i.slice(3)) : 0;
  return { id, in: EP(i), out: o ? EP(o) : null, span_min: span, worked_min: o ? span - (breaks || []).filter(b => !b.paid).reduce((a, b) => a + b.min, 0) : 0, hours_only: false, breaks: breaks || [] };
};
const ED_S1 = ES('s1', '07:00', '15:30', [EB('09:00', '09:10', 'rest'), EB('11:30', '12:00', 'meal')]);
const edRow = (shifts, extra) => {
  const all = shifts.flatMap(s => s.breaks);
  return C.normRow(Object.assign({ id: 'filifera:e1:2026-10-06', company: 'filifera', region: 'CA', employee_uuid: 'e1', employee_name: 'Test Edit', department: 'Trim',
    job_title: 'Tester', work_date: '2026-10-06', first_in: shifts.length ? shifts[0].in : null, last_out: shifts.length ? shifts[shifts.length - 1].out : null, shifts,
    span_min: shifts.reduce((a, s) => a + s.span_min, 0), worked_min: shifts.reduce((a, s) => a + s.worked_min, 0),
    paid_break_min: all.filter(b => b.paid).reduce((a, b) => a + b.min, 0), unpaid_break_min: all.filter(b => !b.paid).reduce((a, b) => a + b.min, 0),
    reg_min: 480, ot_min: 0, dt_min: 0, ot_src: 'gusto', label_src: 'gusto', gusto_total_min: null, approval: null, note: null, flags: [], open: shifts.some(s => !s.out),
    hours_only: false, synced_at: '2026-10-07T12:00:00Z' }, extra || {}));
};
const EDIT_COLS = ['id', 'day_id', 'company', 'region', 'employee_uuid', 'department', 'work_date', 'shift_id', 'action', 'before', 'after', 'note', 'times_status',
  'breaks_status', 'times_error', 'breaks_error', 'times_applied_at', 'breaks_applied_at', 'created_by', 'created_at', 'cancelled_by', 'cancelled_at'];
const ED = o => Object.assign({ id: 'x1', day_id: 'filifera:e1:2026-10-06', company: 'filifera', region: 'CA', employee_uuid: 'e1', department: 'Trim', work_date: '2026-10-06',
  shift_id: 's1', action: 'update', before: C.shiftSnap(ED_S1), after: null, note: null, times_status: 'none', breaks_status: 'none', times_error: null, breaks_error: null,
  times_applied_at: null, breaks_applied_at: null, created_by: 'm@wizardtrees.com', created_at: '2026-10-07T15:00:00Z', cancelled_by: null, cancelled_at: null }, o);
const AFTER = (i, o, breaks) => ({ in: EP(i), out: EP(o), breaks: (breaks || []).map(([s, e, kind]) => ({ start: EP(s), end: EP(e), kind })) });
const OV = (r, edits, today) => C.overlayDay(r, edits, { today: today || '2026-10-08' });
const codes = errs => errs.map(e => e.code);
const SQL_EDITS = (() => { try { return fs.readFileSync(path.join(ROOT, 'supabase', 'ts-edits.sql'), 'utf8'); } catch { return ''; } })();

check('edit window: the current and previous pay period through today, exactly like ts_edit_window (anchor Friday 2026-10-09, 14-day periods)', () => {
  eq(C.EDIT_ANCHOR_END, '2026-10-09'); eq(C.dow(C.EDIT_ANCHOR_END), 5, 'a Friday');
  // the SQL formula, written out: period_end = anchor + 14 * ceil((today - anchor) / 14); from = period_end - 27
  const sqlWin = today => { const end = C.addDays('2026-10-09', 14 * Math.ceil(C.daysBetween('2026-10-09', today) / 14)); return { from: C.addDays(end, -27), to: today }; };
  for (let d = '2026-01-01'; d <= '2027-12-31'; d = C.addDays(d, 1)) eq(C.editWindow(d), sqlWin(d), d);
  eq(C.editWindow('2026-10-21'), { from: '2026-09-26', to: '2026-10-21' });
  eq(C.editWindow('2026-10-10'), { from: '2026-09-26', to: '2026-10-10' }, 'the first day of a period keeps the one before');
  eq(C.editWindow('2026-10-09'), { from: '2026-09-12', to: '2026-10-09' });
  ok(C.canEditDate('2026-09-26', '2026-10-21') && !C.canEditDate('2026-09-25', '2026-10-21'), 'the first editable day');
  ok(C.canEditDate('2026-10-21', '2026-10-21') && !C.canEditDate('2026-10-22', '2026-10-21'), 'never a future day');
  ok(!C.canEditDate('bad', '2026-10-21') && !C.canEditDate('2026-10-20', ''), 'bad dates');
  // the same 14-day grid as both regions' pay periods
  for (const g of C.REGIONS) eq(C.daysBetween(g.anchorEnd, C.EDIT_ANCHOR_END) % 14, 0, g.key + ' grid');
  if (SQL_EDITS) ok(/date '2026-10-09'/.test(SQL_EDITS) && /period_end - 27/.test(SQL_EDITS), 'supabase/ts-edits.sql has another window');
  ok(/function canEditRow\(r\) \{ return editsOn\(\) && !!r && C\.canEditForRun\(r\.work_date, C\.rowTz\(r\), Date\.now\(\)\) && \(rowRegion\(r\) !== 'NY' \|\| mayEdit\('ny'\)\) && !periodClosed\(r\) && !C\.leftDay\(r, S\.people\); \}/.test(block('ts-app')), 'Edit shows only inside the window (now and at the next run), on the row\'s own calendar, never in a pay period Gusto has closed, never for someone who has left');
});
check('a day of someone who has left is shown but changed only in Gusto (2026-10-30)', () => {
  const ppl = [{ company: 'wafgus', employee_uuid: 'u-gone', active: false }, { company: 'wafgus', employee_uuid: 'u-here', active: true }];
  const day = (uuid, ids) => ({ id: 'wafgus:' + uuid + ':2026-10-27', company: 'wafgus', employee_uuid: uuid, shifts: ids.map(id => ({ id })) });
  ok(C.leftDay(day('u-gone', ['123456789']), ppl), 'inactive in ts_people');
  ok(C.leftDay(day('u-new', ['csv-20261027-1']), []), 'a shift rebuilt from the CSV, before the people list loads');
  ok(C.leftDay(day('u-here', ['123456789', 'csv-20261027-2']), ppl), 'any CSV shift on the day');
  ok(!C.leftDay(day('u-here', ['123456789']), ppl), 'someone still there');
  ok(!C.leftDay(day('u-gone', ['123456789']), [{ company: 'slane', employee_uuid: 'u-gone', active: false }]), 'the same uuid at another company is not them');
  ok(!C.leftDay(day('u-other', ['123456789']), ppl) && !C.leftDay(null, ppl), 'nobody known, or no day');
  ok(/if \(C\.leftDay\(raw, S\.people\)\) return C\.LEFT_TEXT;/.test(appFn('noEditMsg')), 'Edit and Add a note say why they are not offered');
  ok(/editsOn\(\) && C\.leftDay\(r, S\.people\) \? h`<p class="pd-fine">\$\{C\.LEFT_TEXT\}\.<\/p>`/.test(block('ts-app')), 'the day panel says it');
  ok(/can only be changed in Gusto$/.test(C.LEFT_TEXT), 'words');
});
check('editor rules mirror ts_edit_submit: start and end, the same day or overnight within 16 h, the start on the work date', () => {
  const v = (a, extra) => codes(C.validateAfter(a, Object.assign({ tz: C.TZ, date: '2026-10-06' }, extra || {})));
  eq(v(AFTER('07:00', '15:30')), [], 'a normal shift');
  eq(v({ in: null, out: EP('15:30'), breaks: [] }), ['no_in']); eq(v({ in: EP('07:00'), out: '', breaks: [] }), ['no_out']);
  eq(v(AFTER('15:30', '07:00')), ['order']); eq(v(AFTER('07:00', '07:00')), ['order'], 'end must be after start');
  eq(v({ in: EP('22:00'), out: '2026-10-07T06:00:00-07:00', breaks: [] }), [], 'overnight 8 h');
  eq(v({ in: EP('14:00'), out: '2026-10-07T06:00:00-07:00', breaks: [] }), [], 'overnight exactly 16 h');
  eq(v({ in: EP('13:59'), out: '2026-10-07T06:00:00-07:00', breaks: [] }), ['overnight'], 'overnight over 16 h');
  eq(v({ in: EP('22:00'), out: '2026-10-08T01:00:00-07:00', breaks: [] }), ['overnight'], 'two days later');
  eq(v({ in: EP('00:30'), out: EP('23:59'), breaks: [] }), [], 'one long day is still the same day');
  eq(v({ in: '2026-10-05T22:00:00-07:00', out: EP('06:00'), breaks: [] }), ['in_date'], 'the start on another day');
  eq(v({ in: '2026-10-05T22:00:00-07:00', out: EP('06:00'), breaks: [] }, { beforeIn: '2026-10-05T21:30:00-07:00' }), [], 'an update may keep the date its start already has');
  eq(v({ in: EP('07:00'), out: EP('15:30'), breaks: [] }, { now: Date.parse(EP('15:00')) }), ['future'], 'the page refuses an end later than now');
  // New York: its own clock decides the day
  eq(codes(C.validateAfter({ in: '2026-10-06T20:00:00-04:00', out: '2026-10-06T23:30:00-04:00', breaks: [] }, { tz: 'America/New_York', date: '2026-10-06' })), []);
  eq(codes(C.validateAfter({ in: '2026-10-06T20:00:00-04:00', out: '2026-10-06T23:30:00-04:00', breaks: [] }, { tz: C.TZ, date: '2026-10-06' })), [], 'the same instants in Pacific are 5 PM to 8:30 PM');
  if (SQL_EDITS) {
    ok(/interval '16 hours'/.test(SQL_EDITS) && /v_out <= v_in/.test(SQL_EDITS), 'ts_edit_submit has other shift rules');
    eq(C.EDIT_RULES.overnightMaxSec, 16 * 3600);
  }
});
check('editor rules mirror ts_edit_submit: at most 6 breaks, each 1 to 240 min, rest or meal, inside the shift, none overlapping', () => {
  const v = (breaks, i, o) => codes(C.validateAfter(AFTER(i || '07:00', o || '15:30', breaks), { tz: C.TZ, date: '2026-10-06' }));
  eq(v([['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]), []);
  eq(v([['07:00', '07:10', 'rest'], ['15:00', '15:30', 'meal']]), [], 'a break may start at the clock-in and end at the clock-out');
  eq(v([['09:00', '09:01', 'rest']]), [], '1 minute');
  eq(v([['09:00', '13:00', 'meal']]), [], '240 minutes');
  eq(v([['09:00', '13:01', 'meal']]), ['brk_len'], '241 minutes');
  eq(v([['09:00', '09:00', 'rest']]), ['brk_order']); eq(v([['09:10', '09:00', 'rest']]), ['brk_order']);
  eq(v([['06:50', '07:05', 'rest']]), ['brk_outside']); eq(v([['15:20', '15:40', 'rest']]), ['brk_outside']);
  eq(v([['09:00', '09:30', 'meal'], ['09:20', '09:30', 'rest']]), ['brk_overlap']);
  eq(v([['09:00', '09:30', 'meal'], ['09:30', '09:40', 'rest']]), [], 'one may start the minute another ends');
  eq(v([['09:00', '09:10', 'nap']]), ['brk_kind']);
  eq(v([['08:00', '08:05', 'rest'], ['08:10', '08:15', 'rest'], ['08:20', '08:25', 'rest'], ['08:30', '08:35', 'rest'], ['08:40', '08:45', 'rest'], ['08:50', '08:55', 'rest']]), [], 'six breaks');
  eq(v([['08:00', '08:05', 'rest'], ['08:10', '08:15', 'rest'], ['08:20', '08:25', 'rest'], ['08:30', '08:35', 'rest'], ['08:40', '08:45', 'rest'], ['08:50', '08:55', 'rest'], ['09:00', '09:05', 'rest']]), ['too_many']);
  eq(codes(C.validateAfter({ in: EP('07:00'), out: EP('15:30'), breaks: [{ start: EP('09:00'), end: null, kind: 'rest' }] }, { tz: C.TZ })), ['brk_missing']);
  // seconds count for order like the server (it keeps seconds): a kept 7:00:30 start is after a 7:00 break
  eq(codes(C.validateAfter({ in: '2026-10-06T07:00:30-07:00', out: EP('15:30'), breaks: [{ start: EP('07:00'), end: EP('07:10'), kind: 'rest' }] }, { tz: C.TZ })), ['brk_outside']);
  const bi = C.validateAfter(AFTER('07:00', '15:30', [['09:00', '09:10', 'rest'], ['06:00', '06:10', 'rest']]), { tz: C.TZ });
  eq(bi.map(e => [e.code, e.brk]), [['brk_outside', 1]], 'an error names its break');
  ok(C.validateAfter(AFTER('07:00', '15:30', [['06:00', '06:10', 'rest']]), { tz: C.TZ })[0].msg.includes('7:00 AM to 3:30 PM'), 'the message says where the shift is');
  if (SQL_EDITS) ok(/jsonb_array_length\(p_after->'breaks'\) > 6/.test(SQL_EDITS) && /interval '1 minute'/.test(SQL_EDITS) && /interval '240 minutes'/.test(SQL_EDITS) &&
    /v_bs < v_in or v_be > v_out/.test(SQL_EDITS) && /in \('rest', 'meal'\)/.test(SQL_EDITS), 'ts_edit_submit has other break rules');
  eq([C.EDIT_RULES.maxBreaks, C.EDIT_RULES.breakMinSec, C.EDIT_RULES.breakMaxSec, C.EDIT_RULES.noteMax], [6, 60, 14400, 500]);
  if (SQL_EDITS) ok(/length\(note\) between 1 and 500/.test(SQL_EDITS), 'the reason limit differs from the table');
});
check('what changed is decided to the minute (seconds never count), like ts_edit_key; add and delete set their parts', () => {
  const before = C.shiftSnap(ED_S1);
  eq(C.editParts('update', before, Object.assign({}, before, { in: '2026-10-06T07:00:59-07:00' })), { times: 'none', breaks: 'none' }, 'seconds');
  eq(C.editParts('update', before, Object.assign({}, before, { out: EP('15:31') })), { times: 'pending', breaks: 'none' });
  eq(C.editParts('update', before, Object.assign({}, before, { breaks: before.breaks.slice().reverse() })), { times: 'none', breaks: 'none' }, 'break order does not matter');
  eq(C.editParts('update', before, Object.assign({}, before, { breaks: [before.breaks[0], Object.assign({}, before.breaks[1], { kind: 'rest' })] })), { times: 'none', breaks: 'pending' }, 'a type change');
  eq(C.editParts('add', null, AFTER('16:00', '18:00')), { times: 'pending', breaks: 'none' });
  eq(C.editParts('add', null, AFTER('16:00', '18:00', [['17:00', '17:10', 'rest']])), { times: 'pending', breaks: 'pending' });
  eq(C.editParts('delete', before, null), { times: 'none', breaks: 'pending' }, 'the browser task deletes a shift');
  ok(C.sameMinute('2026-10-06T14:00:00Z', EP('07:00')), 'the same minute in two spellings');
  ok(C.sameMinute(null, '') && !C.sameMinute(null, EP('07:00')));
});
check('editor fields: an untouched field keeps its timestamp, a changed one is that wall time on the row\'s clock (the next day past midnight)', () => {
  const en = C.entryOf(Object.assign({}, ED_S1, { out: '2026-10-06T15:30:42-07:00' }), C.TZ);
  eq([en.inT, en.outT, en.breaks.map(b => [b.startT, b.endT, b.kind])], ['07:00', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]]);
  eq(C.entryAfter(en, '2026-10-06', C.TZ).out, '2026-10-06T15:30:42-07:00', 'left alone: seconds kept');
  en.outT = '16:15'; en.inT = '06:45';
  const a = C.entryAfter(en, '2026-10-06', C.TZ);
  eq([a.in, a.out], ['2026-10-06T06:45:00-07:00', '2026-10-06T16:15:00-07:00']);
  eq(C.entryAfter(Object.assign(C.newEntry('n'), { inT: '22:00', outT: '06:00', breaks: [{ startT: '01:00', endT: '01:30', kind: 'meal' }] }), '2026-10-06', C.TZ),
    { in: '2026-10-06T22:00:00-07:00', out: '2026-10-07T06:00:00-07:00', breaks: [{ start: '2026-10-07T01:00:00-07:00', end: '2026-10-07T01:30:00-07:00', kind: 'meal' }] }, 'past midnight');
  eq(C.entryAfter(Object.assign(C.newEntry('n'), { inT: '08:00', outT: '16:30' }), '2026-10-06', 'America/New_York'), { in: '2026-10-06T08:00:00-04:00', out: '2026-10-06T16:30:00-04:00', breaks: [] }, 'New York offsets');
  eq(C.entryAfter(Object.assign(C.newEntry('n'), { inT: '08:00', outT: '16:30' }), '2026-12-01', C.TZ).in, '2026-12-01T08:00:00-08:00', 'winter offset');
  eq(C.entryAfter(C.newEntry('n'), '2026-10-06', C.TZ), { in: null, out: null, breaks: [] }, 'blank fields');
  eq([C.parseHhmm('07:05'), C.parseHhmm('7:05'), C.parseHhmm('23:59:00'), C.parseHhmm('24:00'), C.parseHhmm('')].map(x => isNaN(x) ? 'NaN' : x), [425, 425, 1439, 'NaN', 'NaN']);
  eq([C.fmtHhmm('07:05'), C.fmtHhmm('00:00'), C.fmtHhmm('12:30'), C.fmtHhmm('x')], ['7:05 AM', '12:00 AM', '12:30 PM', '']);
  ok(C.entryKey(en) !== C.entryKey(C.entryOf(ED_S1, C.TZ)) && C.entryKey(C.entryOf(ED_S1, C.TZ)) === C.entryKey(C.entryOf(ED_S1, C.TZ)), 'entryKey tells a change');
});
check('overlay math: a waiting change shows the EDITED times and breaks, worked = span - unpaid, totals and first in / last out follow', () => {
  const r = edRow([ED_S1]);
  ok(OV(r, []) === r && OV(r, [ED({ day_id: 'other:day' , times_status: 'pending', after: AFTER('07:30', '15:30') })]) === r, 'a day without edits is the very same row');
  const t = OV(r, [ED({ times_status: 'pending', after: AFTER('07:30', '16:00', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) })]);
  eq([t.first_in, t.last_out, t.span_min, t.worked_min, t.paid_break_min, t.unpaid_break_min], [EP('07:30'), EP('16:00'), 510, 480, 10, 30]);
  eq(t.shifts[0].edited, { times: 'pending', breaks: null, in: true, out: true }, 'only the times are the edit\'s');
  ok(t.shifts[0].breaks === ED_S1.breaks, 'breaks stay Gusto\'s when only the times change');
  eq([t.edit.pending.length, t.edit.attention.length], [1, 0]);
  const b = OV(r, [ED({ breaks_status: 'pending', after: AFTER('07:00', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal'], ['13:30', '13:52', 'meal']]) })]);
  eq([b.worked_min, b.paid_break_min, b.unpaid_break_min], [510 - 52, 10, 52]);
  ok(b.shifts[0].breaks.every(x => x.src === 'edit') && !b.shifts[0].breaks.some(C.breakUnsure), 'a typed break is never a guess (no est. on a 22 min meal)');
  for (const d of [t, b]) for (const s of d.shifts) eq(s.worked_min, s.span_min - s.breaks.filter(x => !x.paid).reduce((a, x) => a + x.min, 0), 'worked = span - unpaid');
  // the 11:59:59 PM automatic clock-out counts as midnight, like the producer
  eq(C.editedShift(null, { in: EP('16:00'), out: EP('23:59').replace(':00-', ':59-'), breaks: [] }, C.TZ).span_min, 480);
});
check('overlay: delete, add, Gusto refusing a change, a change already in Gusto, cancelled, and the latest edit of a shift wins', () => {
  const s2 = ES('s2', '16:00', '18:00');
  const r = edRow([ED_S1, s2]);
  const del = OV(r, [ED({ shift_id: 's2', action: 'delete', after: null, breaks_status: 'pending' })]);
  eq([del.shifts.map(s => s.id), del.worked_min, del.edit.pending.length], [['s1'], 480, 1]);
  const all = OV(edRow([ED_S1]), [ED({ action: 'delete', after: null, breaks_status: 'pending' })]);
  eq([all.deleted_all, all.shifts.length, all.worked_min, C.shiftsText(all)], [true, 0, 0, 'shift deleted'], 'every shift waiting to be deleted');
  const add = OV(edRow([ED_S1]), [ED({ id: 'a1', shift_id: null, action: 'add', before: null, after: AFTER('16:00', '18:00'), times_status: 'pending' })]);
  eq([add.shifts.map(s => s.id), add.shifts[1].add_edit, add.worked_min, add.last_out], [['s1', 'edit:a1'], 'a1', 600, EP('18:00')]);
  // Gusto would not take it: Gusto's values, a Needs a look, nothing pending
  const con = OV(r, [ED({ times_status: 'conflict', times_error: 'clock-in moved', after: AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) })]);
  eq([con.first_in, con.worked_min, con.edit.pending.length, con.edit.attention.length], [EP('07:00'), 600, 0, 1]);
  ok(OV(r, [ED({ times_status: 'failed', after: C.shiftSnap(ED_S1) })]) === r, 'a refused change Gusto already shows needs no look');
  // in Gusto: shown until the next sync brings it, then Gusto's own row is enough
  const sent = OV(r, [ED({ times_status: 'applied', times_applied_at: '2026-10-07T13:00:00Z', after: AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) })]);
  eq([sent.first_in, sent.edit.pending.length, sent.edit.sent, sent.shifts[0].edited.times], [EP('07:30'), 0, true, 'sent'], 'applied after the last sync: still shown, no pill');
  ok(OV(r, [ED({ times_status: 'applied', times_applied_at: '2026-10-07T11:00:00Z', after: AFTER('07:30', '15:30') })]) === r, 'applied before the last sync: plain');
  ok(OV(r, [ED({ times_status: 'cancelled', cancelled_by: 'm@wizardtrees.com', cancelled_at: '2026-10-07T16:00:00Z', after: AFTER('07:30', '15:30') })]) === r, 'cancelled edits never show');
  const two = OV(r, [ED({ id: 'old', times_status: 'conflict', after: AFTER('07:30', '15:30'), created_at: '2026-10-07T10:00:00Z' }),
    ED({ id: 'new', times_status: 'pending', after: AFTER('07:45', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]), created_at: '2026-10-07T11:00:00Z' })]);
  eq([two.first_in, two.edit.attention.length, two.edit.pending.map(e => e.id)], [EP('07:45'), 0, ['new']], 'the newer edit of a shift decides');
  // an added shift in Gusto and synced, its breaks still waiting: they go on Gusto's new shift, never a second copy
  const synced = edRow([ED_S1, ES('g9', '16:00', '18:00')]);
  const tw = OV(synced, [ED({ id: 'a1', shift_id: null, action: 'add', before: null, after: AFTER('16:00', '18:00', [['17:00', '17:10', 'rest']]),
    times_status: 'applied', times_applied_at: '2026-10-07T11:00:00Z', breaks_status: 'pending' })]);
  eq([tw.shifts.map(s => s.id), tw.shifts[1].breaks.length, tw.edit.pending.length], [['s1', 'g9'], 1, 1]);
});
check('overlay: flags and overtime follow the edited day (estimated), Gusto\'s own total no longer applies', () => {
  const noMeal = edRow([ES('s1', '07:00', '15:30', [EB('09:00', '09:10', 'rest'), EB('13:00', '13:10', 'rest')])], {
    flags: [{ code: 'no_meal', sev: 'warn', msg: 'No meal break on a shift over 5 hours' }], gusto_total_min: 510 });
  const fixed = OV(noMeal, [ED({ breaks_status: 'pending', after: AFTER('07:00', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal'], ['13:00', '13:10', 'rest']]) })]);
  eq(fixed.flags.map(f => f.code), [], 'the meal is there now: no flag (and no "differs from Gusto")');
  ok(!C.hasWarn(fixed) && C.hasWarn(noMeal), 'Flagged only follows the board');
  const long = OV(edRow([ED_S1]), [ED({ times_status: 'pending', after: AFTER('07:00', '17:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) })]);
  eq([long.worked_min, long.reg_min, long.ot_min, long.dt_min, long.ot_src], [600, 480, 120, 0, 'est'], 'California daily OT, estimated');
  eq(C.estOvertime({ region: 'CA', worked_min: 480, reg_min: 0, ot_min: 480, dt_min: 0 }, { worked_min: 540, shifts: [{ out: 'x' }] }), { reg_min: 0, ot_min: 540, dt_min: 0, ot_src: 'est' }, 'a day already all OT (past 40 h) stays all OT');
  eq(C.estOvertime({ region: 'NY', company: 'wtny', worked_min: 480, reg_min: 300, ot_min: 180, dt_min: 0 }, { worked_min: 540, shifts: [{ out: 'x' }] }), { reg_min: 300, ot_min: 240, dt_min: 0, ot_src: 'est' }, 'New York past 40 h: added minutes are OT');
  eq(C.estOvertime({ region: 'NY', company: 'wtny', worked_min: 480, reg_min: 480, ot_min: 0, dt_min: 0 }, { worked_min: 600, shifts: [{ out: 'x' }] }), { reg_min: 600, ot_min: 0, dt_min: 0, ot_src: 'est' }, 'New York has no daily OT');
  const same = OV(edRow([ED_S1], { ot_min: 30, reg_min: 450, ot_src: 'gusto' }), [ED({ times_status: 'pending', after: AFTER('07:30', '16:00', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) })]);
  eq([same.reg_min, same.ot_min, same.ot_src], [450, 30, 'gusto'], 'hours unchanged: Gusto\'s overtime stays');
  const open = OV(edRow([ES('s1', '07:00', null, [EB('09:00', '09:10', 'rest')])], { work_date: '2026-10-06', reg_min: null, flags: [{ code: 'missed_out', sev: 'warn' }] }),
    [ED({ times_status: 'pending', breaks_status: 'pending', after: AFTER('07:00', '15:00', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal'], ['13:30', '13:40', 'rest']]) })]);
  eq([open.open, open.worked_min, open.flags.map(f => f.code)], [false, 450, []], 'a missed clock-out filled in: closed, counted, no flag');
  const timesOnly = OV(edRow([ES('s1', '07:00', null, [EB('09:00', '09:10', 'rest')])], { reg_min: null }), [ED({ times_status: 'pending', after: AFTER('07:00', '15:00', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) })]);
  eq([timesOnly.worked_min, timesOnly.shifts[0].breaks.length], [480, 1], 'only the times waiting: the breaks stay Gusto\'s');
});
check('status pills: Pending and Needs a look, with a bubble that says what changed, who made it and when it reaches Gusto', () => {
  const now = Date.parse('2026-10-07T18:30:00Z');   // 11:30 AM Pacific
  eq(['pending', 'attention', 'applied', 'cancelled', 'none', 'replaced'].map(k => C.EDIT_STATUS_WORDS[k]), ['Pending', 'Needs a look', 'In Gusto', 'Cancelled', 'Undone', 'Replaced']);
  eq([ED({ times_status: 'pending' }), ED({ times_status: 'conflict', breaks_status: 'pending' }), ED({ breaks_status: 'failed' }), ED({ times_status: 'applied', breaks_status: 'applied' }),
    ED({ times_status: 'cancelled', cancelled_at: 'x' }), ED({ times_status: 'applied', breaks_status: 'cancelled', cancelled_at: 'x' }), ED({})].map(C.editStatus),
    ['pending', 'attention', 'attention', 'applied', 'cancelled', 'cancelled', 'none']);
  const e = ED({ times_status: 'pending', breaks_status: 'pending', note: 'forgot', created_at: '2026-10-07T18:20:00Z', after: AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['12:00', '12:30', 'meal']]) });
  eq(C.describeEdit(e, C.TZ), ['Start 7:00 AM → 7:30 AM', 'Meal 11:30-12:00 → 12:00-12:30']);
  const tip = C.editTip(e, C.TZ, now);
  for (const want of ['Pending: changed here, not in Gusto yet.', 'Start 7:00 AM → 7:30 AM', 'Start, end and breaks: going to Gusto at noon today',
    'By m@wizardtrees.com, Oct 7, 11:20 AM.', 'Reason: forgot']) ok(tip.includes(want), 'tip is missing ' + J(want) + ': ' + tip);
  ok(!/within minutes/.test(src), 'nothing on the page promises "within minutes" any more: every change goes at 5 AM or on the hour from 7 AM to 7 PM Pacific');
  // the runs, Pacific wall clock (Gianni 2026-10-23: 5 AM, noon and 7 PM; Gianni 2026-11-07: hourly, 5 AM and every
  // hour from 7 AM to 7 PM)
  eq(C.EDIT_RUNS_PT, [300, 420, 480, 540, 600, 660, 720, 780, 840, 900, 960, 1020, 1080, 1140]);
  eq(C.EDIT_RUNS_PT, [5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map(h => h * 60), '5 AM, then every hour on the hour from 7 AM to 7 PM: 14 runs, none at 6 AM, none after 7 PM');
  eq(C.firstEditRun('2026-10-08T02:30:00Z'), Date.parse('2026-10-08T12:00:00Z') / 1000, 'a change made at 7:30 PM is first due at 5 AM the next day');
  eq(C.firstEditRun('2026-10-07T16:10:00Z'), Date.parse('2026-10-07T17:00:00Z') / 1000, 'a change made at 9:10 AM is due at 10 AM');
  // overdue: 30 min after the first run (5 AM, then hourly from 7 AM to 7 PM Pacific) that came after the change, for
  // every part (start and end, breaks, deletes: the same run, the same Gusto save); the page says Late instead of
  // promising when. Gianni 2026-11-07: hourly, so Late fires 30 minutes after the next hourly run.
  eq(C.EDIT_LATE_SEC, 1800);
  const at = (t, part, made) => C.partLate(ED({ [part + '_status']: 'pending', created_at: made || '2026-10-07T15:00:00Z' }), part, t);   // made 8:00 AM Pacific
  eq([at('2026-10-07T15:30:00Z', 'times'), at('2026-10-07T16:29:00Z', 'times'), at('2026-10-07T16:30:00Z', 'times')], [false, false, true], 'start and end: the 9 AM run, plus 30 minutes (no longer within minutes)');
  eq([at('2026-10-07T16:29:00Z', 'breaks'), at('2026-10-07T16:30:00Z', 'breaks')], [false, true], 'breaks: the 9 AM run, plus 30 minutes');
  eq([at('2026-10-07T17:29:00Z', 'times', '2026-10-07T16:10:00Z'), at('2026-10-07T17:30:00Z', 'times', '2026-10-07T16:10:00Z')], [false, true], 'made at 9:10 AM: Late 30 minutes after the 10 AM run');
  eq([at('2026-10-07T21:29:00Z', 'breaks', '2026-10-07T20:05:00Z'), at('2026-10-07T21:30:00Z', 'breaks', '2026-10-07T20:05:00Z')], [false, true], 'made at 1:05 PM: the 2 PM run');
  eq([at('2026-10-07T21:29:00Z', 'times', '2026-10-07T20:05:00Z'), at('2026-10-07T21:30:00Z', 'times', '2026-10-07T20:05:00Z')], [false, true], 'start and end the same');
  eq([at('2026-10-08T02:29:00Z', 'times', '2026-10-08T01:30:00Z'), at('2026-10-08T02:30:00Z', 'times', '2026-10-08T01:30:00Z')], [false, true], 'made at 6:30 PM: the 7 PM run, the last of the day');
  eq([at('2026-10-08T12:29:00Z', 'times', '2026-10-08T03:00:00Z'), at('2026-10-08T12:30:00Z', 'times', '2026-10-08T03:00:00Z')], [false, true], 'made at 8 PM: the next morning\'s 5 AM run');
  eq([at('2026-10-08T12:29:00Z', 'times', '2026-10-08T02:30:00Z'), at('2026-10-08T12:30:00Z', 'times', '2026-10-08T02:30:00Z')], [false, true], 'made at 7:30 PM: Late 30 minutes after 5 AM the next day');
  eq(C.firstEditRun('2026-10-07T11:59:59Z'), Date.parse('2026-10-07T12:00:00Z') / 1000, 'a second before 5 AM: that run');
  eq(C.firstEditRun('2026-10-07T12:00:00Z'), Date.parse('2026-10-07T14:00:00Z') / 1000, 'exactly 5 AM: the 7 AM run (none at 6 AM)');
  eq(C.firstEditRun('2026-10-07T18:59:59Z'), Date.parse('2026-10-07T19:00:00Z') / 1000, 'a second before noon: that run');
  eq(C.firstEditRun('2026-11-10T02:30:00Z'), Date.parse('2026-11-10T03:00:00Z') / 1000, 'standard time: 7 PM PST');
  eq(C.firstEditRun('2026-11-10T17:10:00Z'), Date.parse('2026-11-10T18:00:00Z') / 1000, 'standard time: 9:10 AM PST, the 10 AM run');
  ok(!C.partLate(ED({ times_status: 'applied', created_at: '2026-10-01T15:00:00Z' }), 'times', now) && !C.partLate(ED({ times_status: 'conflict' }), 'times', now), 'only a waiting part is late');
  // the changes below are made at 11:20 AM, so the noon run takes them (made at 8:00 AM, the 9 AM run would, and
  // at 11:30 AM they would read Late)
  const EDN = o => ED(Object.assign({ created_at: '2026-10-07T18:20:00Z' }, o));
  const both = EDN({ times_status: 'pending', breaks_status: 'pending', after: AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['12:00', '12:30', 'meal']]) });   // made 11:20 AM
  eq(C.editPartLines(both, C.TZ, now), ['Start, end and breaks: going to Gusto at noon today'], 'both parts wait for the same run: one line');
  eq(C.editPartLines(both, C.TZ, '2026-10-07T19:10:00Z'), ['Start, end and breaks: going to Gusto now'], 'while its run is on');
  eq(C.editPartLines(both, C.TZ, '2026-10-07T21:00:00Z'), ['Start, end and breaks: late, not in Gusto yet']);
  ok(C.editTip(both, C.TZ, '2026-10-07T21:00:00Z').startsWith('Late: not in Gusto yet.') && !/going to Gusto/.test(C.editTip(both, C.TZ, '2026-10-07T21:00:00Z')), 'the bubble says Late, never the promise');
  ok(C.editTip(both, C.TZ, now).startsWith('Pending: changed here, not in Gusto yet.'), 'on time: Pending');
  eq(C.editPartLines(EDN({ times_status: 'applied', breaks_status: 'pending', after: AFTER('07:30', '15:30', [['12:00', '12:30', 'meal']]) }), C.TZ, now),
    ['Start and end: in Gusto', 'Breaks: going to Gusto at noon today'], 'one part in, one waiting: a line each');
  eq(C.editPartLines(EDN({ action: 'add', before: null, shift_id: null, times_status: 'pending', breaks_status: 'pending', after: AFTER('16:00', '18:00', [['17:00', '17:10', 'rest']]) }), C.TZ, now),
    ['The new shift: going to Gusto at noon today'], 'an added shift and its breaks: one line');
  eq(C.editPartLines(EDN({ action: 'add', before: null, shift_id: null, times_status: 'pending', after: AFTER('16:00', '18:00') }), C.TZ, now), ['The new shift: going to Gusto at noon today']);
  eq(C.editPartLines(EDN({ action: 'delete', after: null, breaks_status: 'pending' }), C.TZ, now), ['Deleting it: going to Gusto at noon today']);
  eq(C.editPartLines(ED({ times_status: 'pending', after: AFTER('07:30', '15:30') }), C.TZ, now), ['Start and end: late, not in Gusto yet'], 'made at 8:00 AM: the 9 AM run passed, so at 11:30 AM it is Late');
  ok(/Deleting it: late, not in Gusto yet/.test(C.editTip(ED({ action: 'delete', after: null, breaks_status: 'pending' }), C.TZ, '2026-10-07T21:00:00Z')), 'a delete waits for the same run');
  // a New York row reads the same runs on its own clock: 5 AM Pacific is 8 AM Eastern, noon is 3 PM, 7 PM is 10 PM
  eq(C.editPartLines(both, 'America/New_York', now), ['Start, end and breaks: going to Gusto at 3 PM today']);
  eq(C.editPartLines(Object.assign({}, both, { created_at: '2026-10-07T21:00:00Z' }), 'America/New_York', '2026-10-07T21:10:00Z'), ['Start, end and breaks: going to Gusto at 6 PM today'], 'made at 2 PM Pacific: the 3 PM run, 6 PM Eastern');
  eq(C.editPartLines(Object.assign({}, both, { created_at: '2026-10-07T21:00:00Z' }), C.TZ, '2026-10-07T21:10:00Z'), ['Start, end and breaks: going to Gusto at 3 PM today']);
  eq(C.editPartLines(Object.assign({}, both, { created_at: '2026-10-08T01:30:00Z' }), 'America/New_York', '2026-10-08T01:40:00Z'), ['Start, end and breaks: going to Gusto at 10 PM today'], 'made at 6:30 PM Pacific: the last run');
  eq(C.editPartLines(Object.assign({}, both, { created_at: '2026-10-08T01:30:00Z' }), C.TZ, '2026-10-08T01:40:00Z'), ['Start, end and breaks: going to Gusto at 7 PM today']);
  eq(C.editPartLines(Object.assign({}, both, { created_at: '2026-10-08T03:00:00Z' }), 'America/New_York', '2026-10-08T03:10:00Z'), ['Start, end and breaks: going to Gusto at 8 AM tomorrow'], 'made at 11 PM Eastern');
  eq(C.editPartLines(Object.assign({}, both, { created_at: '2026-10-08T03:00:00Z' }), C.TZ, '2026-10-08T03:10:00Z'), ['Start, end and breaks: going to Gusto at 5 AM tomorrow'], 'made at 8 PM Pacific');
  ok(C.editTip(ED({ times_status: 'conflict', times_error: 'Clock-in moved in Gusto.', after: AFTER('07:30', '15:30') }), C.TZ, now).includes('Clock-in moved in Gusto.'), 'the reason Gusto gave');
  eq(C.describeEdit(ED({ action: 'delete', after: null }), C.TZ), ['Delete the shift 7:00 AM - 3:30 PM']);
  eq(C.describeEdit(ED({ action: 'add', before: null, after: AFTER('16:00', '18:00', [['17:00', '17:10', 'rest']]) }), C.TZ), ['Add a shift 4:00 PM - 6:00 PM', 'with rest 5:00-5:10']);
  eq(C.describeEdit(ED({ after: C.shiftSnap(ED_S1) }), C.TZ), ['Back to what Gusto has']);
  eq(C.describeEdit(ED({ after: AFTER('07:00', '15:30', [['09:00', '09:10', 'rest']]) }), C.TZ), ['Remove meal 11:30-12:00']);
  eq(C.editPartLines(ED({ times_status: 'cancelled', cancelled_by: 'superseded', cancelled_at: 'x' }), C.TZ, now), ['Replaced by a later change']);
  eq(C.editPartLines(ED({ times_status: 'cancelled', cancelled_by: 'superseded', cancelled_at: 'x' }), C.TZ, now, ED({ id: 'x2', created_by: 'b@wizardtrees.com', created_at: '2026-10-07T17:05:00Z' })),
    ["Replaced by b@wizardtrees.com's change, Oct 7, 10:05 AM"], 'naming the change that replaced it');
  // when changes reach Gusto: 5 AM and every hour from 7 AM to 7 PM Pacific, said on the row's clock
  eq(C.editTimingText(C.TZ, now), 'Changes go to Gusto at 5 AM and every hour from 7 AM to 7 PM.');
  eq(C.editTimingText('America/New_York', now), 'Changes go to Gusto at 8 AM and every hour from 10 AM to 10 PM.');
  eq([C.editRunsText(C.TZ, '2026-01-15T20:00:00Z'), C.editRunsText('America/New_York', '2026-01-15T20:00:00Z')], ['5 AM and every hour from 7 AM to 7 PM', '8 AM and every hour from 10 AM to 10 PM'], 'the same in winter (standard time)');
  eq([C.clockShort('2026-10-07T12:00:00-07:00', C.TZ), C.clockShort('2026-10-07T00:00:00-07:00', C.TZ), C.clockShort('2026-10-07T12:30:00-07:00', C.TZ)], ['noon', 'midnight', '12:30 PM']);
  eq([C.nextEditRun(now, C.TZ), C.nextEditRun('2026-10-07T21:00:00Z', C.TZ), C.nextEditRun('2026-10-08T02:00:00Z', 'America/New_York'), C.nextEditRun('2026-10-08T05:00:00Z', C.TZ)],
    ['at noon today', 'at 3 PM today', 'at 8 AM tomorrow', 'at 5 AM tomorrow']);
  eq([C.nextEditRun('2026-10-07T15:00:00Z', 'America/New_York'), C.nextEditRun('2026-10-07T10:00:00Z', C.TZ), C.nextEditRun('2026-10-07T10:00:00Z', 'America/New_York')],
    ['at noon today', 'at 5 AM today', 'at 8 AM today'], 'New York at 11 AM (the 9 AM Pacific run); 3 AM Pacific (6 AM Eastern)');
  eq([C.nextEditRun('2026-10-07T13:00:00Z', C.TZ), C.nextEditRun('2026-10-07T13:00:00Z', 'America/New_York')], ['at 7 AM today', 'at 10 AM today'], '6 AM Pacific: no 6 AM run, so 7 AM (10 AM Eastern)');
  eq(C.nextEditRun('2026-10-08T02:00:00Z', C.TZ), 'at 5 AM tomorrow', 'exactly 7 PM: that run has started, so the next one');
  eq(C.nextEditRun('2026-10-07T19:00:00Z', C.TZ), 'at 1 PM today', 'exactly noon: the 1 PM run');
  // New York just after midnight Eastern (9:30 PM Pacific the evening before): the 5 AM Pacific run is 8 AM that day
  eq(C.nextEditRun('2026-10-07T04:30:00Z', 'America/New_York'), 'at 8 AM today', '12:30 AM Eastern');
  eq(C.nextEditRun('2026-10-07T04:30:00Z', C.TZ), 'at 5 AM tomorrow', 'the same moment on a Pacific row');
  // the 5 AM run on the daylight saving days: Sun Nov 1 2026 (fall back at 2 AM) and Sun Mar 14 2027 (spring forward)
  eq(C.firstEditRun('2026-11-01T08:30:00Z'), Date.parse('2026-11-01T13:00:00Z') / 1000, 'Nov 1, 1:30 AM PDT: 5 AM is PST');
  eq(C.firstEditRun('2026-11-01T09:30:00Z'), Date.parse('2026-11-01T13:00:00Z') / 1000, 'Nov 1, the second 1:30 AM (PST)');
  eq(C.firstEditRun('2026-11-01T13:00:00Z'), Date.parse('2026-11-01T15:00:00Z') / 1000, 'Nov 1, at 5 AM: 7 AM PST');
  eq([C.nextEditRun('2026-11-01T09:30:00Z', C.TZ), C.nextEditRun('2026-11-01T09:30:00Z', 'America/New_York')], ['at 5 AM today', 'at 8 AM today']);
  eq(C.firstEditRun('2027-03-14T09:30:00Z'), Date.parse('2027-03-14T12:00:00Z') / 1000, 'Mar 14, 1:30 AM PST: 5 AM is PDT');
  eq(C.firstEditRun('2027-03-14T12:00:00Z'), Date.parse('2027-03-14T14:00:00Z') / 1000, 'Mar 14, at 5 AM: 7 AM PDT');
  eq([C.nextEditRun('2027-03-14T09:30:00Z', C.TZ), C.nextEditRun('2027-03-14T09:30:00Z', 'America/New_York')], ['at 5 AM today', 'at 8 AM today']);
  eq([C.editRunsText(C.TZ, '2026-11-01T20:00:00Z'), C.editRunsText('America/New_York', '2027-03-14T20:00:00Z')], ['5 AM and every hour from 7 AM to 7 PM', '8 AM and every hour from 10 AM to 10 PM'], 'the words on both days');
  eq([C.editRunsText('America/New_York', '2026-11-01T20:00:00Z'), C.editRunsText(C.TZ, '2027-03-14T20:00:00Z')], ['8 AM and every hour from 10 AM to 10 PM', '5 AM and every hour from 7 AM to 7 PM'], 'and the other clock on each day');
  eq([C.partLate(ED({ times_status: 'pending', created_at: '2026-11-01T09:30:00Z' }), 'times', '2026-11-01T13:29:00Z'),
    C.partLate(ED({ times_status: 'pending', created_at: '2026-11-01T09:30:00Z' }), 'times', '2026-11-01T13:30:00Z')], [false, true], 'Late 30 minutes after 5 AM PST');
  // the page: the pills sit above the flag pills, open the same bubble, and never count as flags
  const app = block('ts-app');
  ok(/class="flag eatt" title="\$\{tip\(ed\.attention\)\}" tabindex="0">Needs a look</.test(appFn('editPills')) && /class="flag epend" title="\$\{tip\(ed\.pending\)\}" tabindex="0">\$\{word\}</.test(appFn('editPills')) && /\? 'Late' : 'Pending'/.test(appFn('editPills')), 'pills');
  ok(/C\.flagsHtml\(r\.flags, r\.region\)/.test(appFn('flagsCell')) && /editPills\(r\)/.test(appFn('flagsCell')) && /editPills\(r\)/.test(appFn('flagPills')), 'table cells and phone cards both carry them');
  ok(/const TIP_SEL = '[^']*\.flag[^']*';/.test(app), 'a pill opens the bubble like a flag');
  const pend = OV(edRow([ED_S1]), [ED({ times_status: 'pending', after: AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) })]);
  eq(C.totals([pend]).warn, pend.flags.filter(f => C.flagSev(f) === 'warn').length, 'a Pending pill is not a flag');
  ok(pend.flags.every(f => C.FLAG_CODES.includes(f.code)), 'only the spec flag codes');
  ok(/\.flag\.epend\{/.test(src) && /\.flag\.eatt\{/.test(src), 'pill styles');
  const leg = markup.match(/<div class="legend">[\s\S]*?\n {14}<\/div>/)[0];
  ok(/flag epend">Pending</.test(leg) && /flag eatt">Needs a look</.test(leg), 'the Key explains both');
});
check('supersede and submit: a later edit of the same shift replaces a waiting one, like ts_edit_submit; the server\'s refusals', () => {
  const raw = edRow([ED_S1, ES('s2', '16:00', '18:00')]);
  const ctx = (id, extra) => Object.assign({ email: 'm@wizardtrees.com', now: '2026-10-07T18:00:00Z', today: '2026-10-07', id }, extra || {});
  let res = C.submitEdit([], raw, { shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]), note: '  late bus ' }, ctx('e1'));
  ok(res.ok, res.error);
  eq(Object.keys(res.edit).sort(), [...EDIT_COLS].sort(), 'a ts_edits row');
  eq([res.edit.times_status, res.edit.breaks_status, res.edit.note, res.edit.shift_id, res.edit.created_by], ['pending', 'none', 'late bus', 's1', 'm@wizardtrees.com']);
  eq(res.edit.before, C.shiftSnap(ED_S1), 'before = the shift as Gusto has it');
  const marked = res.edits.map(e => Object.assign({}, e, { breaks_status: 'conflict' }));   // pretend its breaks part had failed
  res = C.submitEdit(marked, raw, { shift_id: 's1', action: 'update', after: AFTER('07:45', '15:30') }, ctx('e2'));
  ok(res.ok, res.error);
  const old = res.edits.find(e => e.id === 'e1');
  eq([old.times_status, old.breaks_status, old.cancelled_by], ['cancelled', 'conflict', 'superseded'], 'waiting parts cancelled, others kept');
  eq([res.edit.times_status, res.edit.breaks_status], ['pending', 'pending']);
  const other = C.submitEdit(res.edits, raw, { shift_id: 's2', action: 'delete' }, ctx('e3'));
  ok(other.ok && other.edits.find(e => e.id === 'e2').times_status === 'pending', 'another shift is left alone');
  eq([other.edit.times_status, other.edit.breaks_status, other.edit.after], ['none', 'pending', null]);
  // nothing changed: refused, unless it replaces a waiting edit (putting the shift back as Gusto has it)
  ok(!C.submitEdit([], raw, { shift_id: 's1', action: 'update', after: C.shiftSnap(ED_S1) }, ctx('x')).ok, 'nothing to change');
  const back = C.submitEdit(other.edits, raw, { shift_id: 's1', action: 'update', after: C.shiftSnap(ED_S1) }, ctx('e4'));
  ok(back.ok && back.edit.times_status === 'none' && back.edit.breaks_status === 'none' && back.edits.find(e => e.id === 'e2').cancelled_by === 'superseded', 'a revert replaces the waiting edit');
  // adds never supersede; the same add twice is refused
  const a1 = C.submitEdit([], raw, { shift_id: null, action: 'add', after: AFTER('19:00', '20:00') }, ctx('a1'));
  ok(a1.ok && a1.edit.shift_id === null && a1.edit.before === null);
  ok(!C.submitEdit(a1.edits, raw, { action: 'add', after: AFTER('19:00', '20:00') }, ctx('a2')).ok, 'the same add again');
  ok(C.submitEdit(a1.edits, raw, { action: 'add', after: AFTER('19:00', '20:30') }, ctx('a3')).ok, 'another add');
  // refusals
  const no = (input, c) => C.submitEdit([], raw, input, c || ctx('n')).error;
  ok(/pay periods/.test(no({ shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30') }, ctx('n', { today: '2026-11-20' }))), 'outside the window');
  ok(/not happened yet/.test(no({ shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30') }, ctx('n', { today: '2026-10-05' }))), 'a future day');
  ok(/not on this day any more/.test(no({ shift_id: 'gone', action: 'update', after: AFTER('07:30', '15:30') })), 'a shift no longer on the row');
  ok(/no Gusto shift id/.test(no({ shift_id: 's1', action: 'add', after: AFTER('19:00', '20:00') })), 'an add with a shift id');
  ok(/update, add, delete or note/.test(no({ shift_id: 's1', action: 'merge' })), 'unknown action');
  ok(/End must be after|end must be after/i.test(no({ shift_id: 's1', action: 'update', after: AFTER('15:30', '07:30') })), 'the shift rules');
  ok(/500 characters/.test(no({ shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30'), note: 'x'.repeat(501) })), 'the reason limit');
  // cancel: the creator or an admin, only while something waits
  const c1 = C.submitEdit([], raw, { shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) }, ctx('c1'));
  ok(!C.cancelEdit(c1.edits, 'c1', { email: 'someone@wizardtrees.com' }).ok, 'someone else');
  const cx = C.cancelEdit(c1.edits, 'c1', { email: 'boss@wizardtrees.com', is_admin: true, now: '2026-10-07T19:00:00Z' });
  ok(cx.ok && cx.edit.times_status === 'cancelled' && cx.edit.breaks_status === 'none' && cx.edit.cancelled_by === 'boss@wizardtrees.com', 'an admin');
  ok(!C.cancelEdit(cx.edits, 'c1', { email: 'm@wizardtrees.com' }).ok, 'nothing waits any more');
  ok(C.cancelEdit(c1.edits, 'c1', { email: 'm@wizardtrees.com' }).ok, 'the creator');
  if (SQL_EDITS) ok(/cancelled_by = 'superseded'/.test(SQL_EDITS) && /'pending' in \(e\.times_status, e\.breaks_status\)/.test(SQL_EDITS) && /This shift is already waiting to be added/.test(SQL_EDITS), 'supersede differs from ts_edit_submit');
  // an older edit Gusto refused reads as Replaced once a later edit of the shift exists
  const rep = C.replacedEdits([ED({ id: 'r1', times_status: 'conflict', created_at: '2026-10-07T10:00:00Z' }), ED({ id: 'r2', times_status: 'pending', created_at: '2026-10-07T11:00:00Z' })]);
  eq([...rep], ['r1']);
  eq(C.editShownStatus(ED({ id: 'r1', times_status: 'conflict' }), rep), 'replaced');
});
check('the day editor: entries as the board shows them, what Save sends (one submit per changed shift), and the preview', () => {
  const s2 = ES('s2', '16:00', '18:00');
  const raw = edRow([ED_S1, s2]);
  const waitDel = ED({ id: 'd1', shift_id: 's2', action: 'delete', after: null, breaks_status: 'pending' });
  const waitAdd = ED({ id: 'a1', shift_id: null, action: 'add', before: null, after: AFTER('19:00', '20:00'), times_status: 'pending', created_by: 'other@wizardtrees.com' });
  const edits = [waitDel, waitAdd];
  const board = OV(raw, edits);
  const me = { email: 'm@wizardtrees.com', is_admin: false };
  const en = C.editorEntries(raw, board, edits, me);
  eq(en.map(e => [e.kind, e.id, !!e.del, e.readonly || '', e.pendingIds]), [['shift', 's1', false, '', []], ['shift', 's2', true, '', ['d1']], ['add', null, false, 'theirs', []]]);
  ok(C.editorEntries(raw, board, edits, { email: 'boss@wizardtrees.com', is_admin: true })[2].readonly === undefined, 'an admin may change anyone\'s add');
  const plan0 = C.editPlan(raw, en, {});
  eq([plan0.ops, plan0.errors], [[], {}], 'nothing touched: nothing sent');
  // change shift 1's end and keep shift 2 (undo the waiting delete): one update, one revert that replaces the delete
  en[0].outT = '16:00'; en[0].outT = '15:45'; en[1].del = false;
  const plan = C.editPlan(raw, en, {});
  eq(plan.ops.map(o => [o.type, o.action, o.shift_id]), [['submit', 'update', 's1'], ['submit', 'update', 's2']]);
  eq(plan.ops[0].after.out, EP('15:45'));
  eq(plan.ops[1].after, C.shiftSnap(s2), 'shift 2 back as Gusto has it');
  // a new shift, and deleting a shift
  const en2 = C.editorEntries(raw, OV(raw, []), [], me);
  en2[1].del = true;
  en2.push(Object.assign(C.newEntry('n1'), { inT: '19:00', outT: '20:00' }));
  eq(C.editPlan(raw, en2, {}).ops.map(o => [o.type, o.action, o.shift_id]), [['submit', 'delete', 's2'], ['submit', 'add', null]]);
  // a waiting add of mine that changes: cancelled and added again; deleted: cancelled
  const mine = C.editorEntries(raw, OV(raw, [Object.assign({}, waitAdd, { created_by: me.email })]), [Object.assign({}, waitAdd, { created_by: me.email })], me);
  mine[2].outT = '20:30';
  eq(C.editPlan(raw, mine, {}).ops.map(o => [o.type, o.id || o.action]), [['cancel', 'a1'], ['submit', 'add']]);
  mine[2].del = true;
  eq(C.editPlan(raw, mine, {}).ops.map(o => [o.type, o.id]), [['cancel', 'a1']]);
  // putting a shift back with nothing waiting sends nothing
  const en3 = C.editorEntries(raw, OV(raw, []), [], me);
  en3[0].outT = '16:00'; en3[0].outT = '15:30';
  eq(C.editPlan(raw, en3, {}).ops, []);
  // any problem: nothing is sent, the shift with the problem says why
  en3[0].outT = '06:00'; en3.push(Object.assign(C.newEntry('n2'), { inT: '19:00', outT: '20:00' }));
  const bad = C.editPlan(raw, en3, {});
  eq([bad.ops, Object.keys(bad.errors)], [[], [en3[0].key]]);
  const ov = C.editorEntries(raw, OV(raw, []), [], me); ov.push(Object.assign(C.newEntry('n3'), { inT: '17:00', outT: '19:00' }));
  eq(C.editPlan(raw, ov, {}).errors.n3.map(e => e.code), ['shift_overlap'], 'a new shift over an existing one');
  // hours entered: read-only, its hours still count in the preview
  const he = edRow([Object.assign(ES('h1', '00:00', '23:59'), { hours_only: true, worked_min: 360, span_min: 360 })], { hours_only: true });
  const hen = C.editorEntries(he, he, [], me);
  eq([hen[0].readonly, C.editPlan(he, hen, {}).ops, C.entriesPreview(hen, he.work_date, C.TZ).worked], ['hours', [], 360]);
  // the preview: worked = span - unpaid, as on the board
  const pv = C.editorEntries(raw, OV(raw, []), [], me);
  eq(C.entriesPreview(pv, raw.work_date, C.TZ), { worked: 480 + 120, paid: 10, unpaid: 30, incomplete: false });
  pv[1].breaks.push({ startT: '17:00', endT: '17:30', kind: 'meal', orig: null }); pv[0].outT = '16:00';
  eq(C.entriesPreview(pv, raw.work_date, C.TZ), { worked: 510 + 90, paid: 10, unpaid: 60, incomplete: false });
  pv.push(C.newEntry('blank'));
  ok(C.entriesPreview(pv, raw.work_date, C.TZ).incomplete, 'a shift without times is left out and said so');
});
check('demo: made-up edits shaped like ts_edits (waiting, a conflict, a failure, in Gusto, cancelled, a New York add), all inside the window and valid', () => {
  const es = demo.edits;
  ok(Array.isArray(es) && es.length >= 6, 'demo edits');
  const emails = new Set(demo.access.map(a => a.email));
  for (const e of es) {
    eq(Object.keys(e).sort(), [...EDIT_COLS].sort(), 'columns of ' + e.id);
    ok(/^demo-edit-\d+$/.test(e.id), 'id ' + e.id);
    ok(emails.has(e.created_by) && (!e.cancelled_by || emails.has(e.cancelled_by) || e.cancelled_by === 'superseded'), 'made-up sign-ins only: ' + e.created_by);
    const r = demo.rows.find(x => x.id === e.day_id);
    ok(r && r.company === e.company && r.employee_uuid === e.employee_uuid && r.work_date === e.work_date && r.department === e.department, e.id + ' day');
    ok(C.canEditDate(e.work_date, demo.todays[r.region]), e.id + ' inside the window');
    if (e.after) eq(C.validateAfter(e.after, { tz: C.rowTz(r), date: r.work_date, beforeIn: e.before && e.before.in }), [], e.id + ' after is valid');
    if (e.shift_id) ok(r.shifts.some(s => s.id === e.shift_id), e.id + ' shift on the row');
  }
  const st = es.map(e => C.editStatus(e));
  for (const want of ['pending', 'attention', 'applied', 'cancelled']) ok(st.includes(want), 'a ' + want + ' edit');
  ok(es.some(e => e.times_status === 'conflict') && es.some(e => e.breaks_status === 'failed'), 'a conflict and a failure');
  ok(es.some(e => e.action === 'add' && e.region === 'NY' && e.times_status === 'pending'), 'a New York shift waiting to be added');
  ok(es.every(e => !/gianni|kelsey|scott/i.test(e.created_by)), 'no real sign-ins');
  // the board: waiting changes show, the cancelled one does not, the one in Gusto is plain; a note added here never
  // touches the hours or their pills (section 18 checks how notes show)
  const idx = new Map(); for (const e of es) { if (!idx.has(e.day_id)) idx.set(e.day_id, []); idx.get(e.day_id).push(e); }
  for (const [id, list] of idx) {
    const r = C.normRow(demo.rows.find(x => x.id === id));
    const o = C.overlayDay(r, list, { today: demo.todays[r.region] });
    const s = list.filter(e => !C.isNoteEdit(e)).map(C.editStatus);
    if (!s.length) { ok(o === r, id + ' only notes: the row as Gusto has it'); continue; }
    if (s.includes('pending')) ok(o.edit && o.edit.pending.length, id + ' Pending');
    if (s.includes('attention')) ok(o.edit && o.edit.attention.length && o.worked_min === r.worked_min, id + ' Needs a look, Gusto\'s hours');
    if (s.every(x => x === 'cancelled' || x === 'applied')) ok(o === r, id + ' plain');
    for (const sh of o.shifts) if (!sh.hours_only && sh.out) eq(sh.worked_min, sh.span_min - sh.breaks.filter(b => !b.paid).reduce((a, b) => a + b.min, 0), id + ' worked = span - unpaid');
  }
  // the whole flow in memory, as the demo page runs it: submit, the board shows it, cancel, it is gone
  const r = C.normRow(demo.rows.filter(x => !x.open && !x.hours_only && x.shifts.length === 1 && x.region === 'CA' && C.canEditDate(x.work_date, demo.todays.CA) && !idx.has(x.id))[0]);
  const snap = C.shiftSnap(r.shifts[0]);
  const later = C.zIso(C.zDate(Date.parse(snap.out) + 900000, C.TZ), C.zMinutes(Date.parse(snap.out) + 900000, C.TZ), C.TZ);
  const sub = C.submitEdit(es, r, { shift_id: r.shifts[0].id, action: 'update', after: Object.assign({}, snap, { out: later }) }, { email: 'trim.lead@wizardtrees.com', now: NOW, id: 'demo-edit-900' });
  ok(sub.ok, sub.error);
  const shown = C.overlayDay(r, sub.edits, { today: demo.todays.CA });
  eq([shown.worked_min - r.worked_min, shown.edit.pending.length], [15, 1]);
  const gone = C.cancelEdit(sub.edits, 'demo-edit-900', { email: 'trim.lead@wizardtrees.com', now: NOW });
  ok(gone.ok && C.overlayDay(r, gone.edits, { today: demo.todays.CA }) === r, 'cancelled: the row is Gusto\'s again');
  // the demo flags still come from the producer's rules, now shared with the board's overlay
  ok(/const flagsFor = \(day, today\) => C\.dayFlagsCA\(day, today\);/.test(block('ts-demo')) && /const flagsForNY = \(day, today, tz\) => C\.dayFlagsNY\(day, today, tz\);/.test(block('ts-demo')), 'one copy of the flag rules');
  ok(/S\.edits = new Map\(\(d\.edits \|\| \[\]\)\.map\(e => \[e\.id, e\]\)\); S\.editsState = 'ok';/.test(appFn('loadDemo')), 'the demo page loads them');
  ok(/C\.submitEdit\(list, raw,/.test(appFn('runEditOp')) && /C\.cancelEdit\(list, op\.id,/.test(appFn('runEditOp')), 'demo saves with the same rules, in memory');
});
check('page: reads ts_edits with the days (paged), a missing table turns Edit off without an error, saves through ts_edit_submit / ts_edit_cancel', () => {
  const app = block('ts-app');
  const fe = appFn('fetchEdits');
  ok(/fetchAll\(\(\) => sb\.from\('ts_edits'\)\.select\('\*'\)\.gte\('work_date', from\)\.lte\('work_date', to\)\.order\('created_at'\)\.order\('id'\)\)/.test(fe), 'paged read of the visible dates');
  ok(/\} catch \(e\) \{/.test(fe) && /isSetupError\(e\) \? 'missing'/.test(fe) && !/loadErr|throw/.test(fe), 'never throws, never shows a page error; a missing table = feature off');
  ok(/await fetchEdits\(from, to\);/.test(appFn('fetchDays')), 'after the days load');
  ok(/function editsLoaded\(\) \{ return DEMO \|\| S\.editsState === 'ok' \|\| S\.editsState === 'error'; \}/.test(app) &&
    /function editsOn\(\) \{ return !!S\.me && editsLoaded\(\) && \(DEMO \|\| !!S\.me\.is_admin \|\| EDITS_FOR_MANAGERS\); \}/.test(app), 'Edit only while the server has ts_edits');
  ok(/if \(S\.editsState === 'missing'\) S\.editsState = 'off';/.test(appFn('reload')), 'a reload tries again (the SQL may have been applied since)');
  const ro = appFn('runEditOp');
  ok(/sb\.rpc\('ts_edit_submit', Object\.assign\(\{ p_day_id: raw\.id, p_shift_id: op\.shift_id, p_action: op\.action, p_after: op\.after, p_note: note \|\| null \},\s*op\.shift_id != null \? \{ p_expect: op\.expect \|\| \[\] \} : \{\}\)\)/.test(ro), 'ts_edit_submit args (p_expect for an update or delete)');
  ok(/sb\.rpc\('ts_edit_cancel', \{ p_id: op\.id \}\)/.test(ro), 'ts_edit_cancel args');
  ok(/C\.supersede\(/.test(ro) && /await fetchEdits\(raw\.work_date, raw\.work_date\)/.test(appFn('saveDayEdits')), 'replaced edits marked at once, then the day re-read');
  if (SQL_EDITS) ok(/function public\.ts_edit_submit\(p_day_id text, p_shift_id text, p_action text,\s*p_after jsonb, p_note text\)/.test(SQL_EDITS) && /function public\.ts_edit_cancel\(p_id uuid\)/.test(SQL_EDITS), 'the RPCs in supabase/ts-edits.sql');
  ok(/function boardRows\(\) \{ return withTaps\(withPlaces\(C\.overlayRows\(\[\.\.\.S\.rows\.values\(\), \.\.\.C\.pendingBlankRows\(S\.rows, \[\.\.\.S\.edits\.values\(\)\], S\.people, S\.companies\)\], editIndex\(\), \{ now: Date\.now\(\), todayOf: rowToday, known: d => covered\(d, d\) \}\)\)\); \}/.test(app) && /C\.filterRows\(boardRows\(\),/.test(appFn('baseRows')), 'the board (tables, cards, totals, CSV) shows waiting changes, midnight settled with the days it has loaded');
  ok(/C\.editPlan\(raw0, E\.entries, \{ now: Date\.now\(\), neighbors: neighborShifts\(raw0\) \}\)/.test(appFn('saveDayEdits')) && /if \(Object\.keys\(plan\.errors\)\.length\)/.test(appFn('saveDayEdits')), 'Save checks everything first');
  ok(/if \(failed\.has\(op\.key\)\) continue;/.test(appFn('saveDayEdits')), 'a failed cancel never lets its new add through');
});
check('page: an Edit button at the row end (desktop) and in a card\'s detail (phone), the editor copy, history, and the admin Edits list', () => {
  const app = block('ts-app');
  ok(/\$\{editCell\(r\)\}<\/tr>/.test(appFn('dayRowOf')) && /\$\{editCell\(r\)\}<\/tr>/.test(appFn('empRow')), 'the last cell of a day row');
  ok(/data-act="edit-day" data-k="\$\{r\.id\}"/.test(appFn('editCell')) && /canEditRow\(r\)/.test(appFn('editCell')), 'only inside the window');
  ok(/edTd\(\)/.test(appFn('groupRow')) && /edTd\(\)/.test(appFn('empCard')), 'group and total rows keep the column count');
  ok(/canEditRow\(r\) \? h`<div class="pd-act">\$\{tapBtn\(r, ''\)\}\$\{mv \|\| ok \? h`<div class="pd-place">\$\{mv\}\$\{ok\}<\/div>` : ''\}<button type="button" class="btn" data-act="edit-day"/.test(appFn('detailBody')) && /mv = canEditRow\(r\) \? moveBtns\(r, 'pmove'\) : ''/.test(appFn('detailBody')) && /histList\(r\)/.test(appFn('detailBody')), 'phone: in the detail, with the history');
  const eb = appFn('editorBody');
  ok(/C\.editTimingText\(tz\)/.test(eb) && /Times are \$\{C\.regionDef\(raw\.region\)\.tzName\}/.test(eb), 'the editor says when changes reach Gusto, and the time zone');
  ok(/data-act="ed-add-shift"/.test(eb) && /id="edNote"/.test(eb) && /id="edPreview"/.test(eb) && /editorHistory\(raw, tz\)/.test(eb), 'add a shift, reason, preview, history');
  const eh = appFn('entryHtml');
  for (const want of ['Paid rest', 'Unpaid meal', 'data-act="ed-add-brk"', 'data-act="ed-rm-brk"', 'Delete this shift', 'Keep this shift', 'type="time"'])
    ok(eh.includes(want), 'the editor is missing ' + want);
  ok(/<div id="editPanel" class="overlay no-print" hidden>/.test(markup) && /<form class="sheet-body" id="edForm" novalidate><\/form>/.test(markup), 'the editor container (never printed)');
  const phone = src.match(new RegExp(PHONE_CSS.replace(/[()]/g, '\\$&') + '\\{([\\s\\S]*?)\\n  \\}\\n'))[1];
  ok(/#editPanel\{padding:0;border-width:0\}/.test(phone) && /#editPanel \.sheet\{width:100%;min-height:100%/.test(phone), 'a full-screen sheet on a phone');
  ok(/#editPanel input,#editPanel select\{font-size:16px;min-height:44px;width:100%;max-width:none\}/.test(phone), '16px fields, 44px taps');
  ok(/\.ed-brk\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/.test(phone), 'break rows fit 320px (no sideways scroll)');
  ok(/env\(safe-area-inset-bottom/.test(phone.slice(phone.indexOf('#editPanel'))), 'Save clears the home indicator');
  ok(/if \(!\$\('editPanel'\)\.hidden\) \{ requestCloseEditor\(\); return; \}/.test(app) && /editorDirty\(\) && E\.confirm !== 'close'/.test(appFn('requestCloseEditor')), 'Escape asks before throwing typed changes away');
  ok(/\.ts th\.c-edit,\.ts td\.c-edit,\.ts col\.w-edit\{display:none\}/.test(src.slice(src.indexOf('@media print'))), 'print leaves the Edit column out');
  ok(/table\.ts\.day-t\.ed\{min-width:1536px\}/.test(src), 'the narrower-window tables make room for the Edit column');
  const ea = appFn('editsAdminHtml');
  ok(/\['all', 'All'\], \['pending', 'Pending'\], \['conflict', 'Conflict'\], \['failed', 'Failed'\]/.test(ea) && /e\.work_date >= S\.from && e\.work_date <= S\.to/.test(ea), 'Admin > Edits: the dates on screen, filtered to pending / conflict / failed');
  ok(/canX = mayCancel\(e\) && \(st === 'pending' \|\| clear\)/.test(appFn('editAdminRow')) && /canX \? h`<button type="button" class="btn sm \$\{done \? 'primary' : 'danger'\}" data-act="adm-e-x"/.test(appFn('editAdminRow')) && /case 'adm-e-x-yes': adminCancelEdit\(d\.id\); break;/.test(app), 'Cancel for waiting ones and Clear for Needs a look, after a confirm');
  ok(/editsOn\(\) \? \[\['edits', 'Edits'\]\] : \[\]/.test(appFn('renderAdminTabs')), 'the Edits tab only once the server has ts_edits');
  ok(/\(a\.is_admin \|\| e\.created_by === a\.email\)/.test(appFn('mayCancel')), 'cancel: the creator or an admin, like ts_edit_cancel');
  ok(!/em dash/.test('') && !src.includes('—'), 'no em dashes');
});

check('Save never sends from a stale copy: the editor reads the day again when it opens and before Save, and refuses when it changed', () => {
  const s2 = ES('s2', '16:00', '18:00');
  const raw = edRow([ED_S1, s2]);
  const st0 = C.dayStamp(raw, []);
  eq(C.dayStamp(C.normRow(JSON.parse(JSON.stringify(raw))), []), st0, 'the same day reads the same');
  eq(C.dayStamp(edRow([ED_S1, s2], { synced_at: '2026-10-08T12:00:00Z' }), []), st0, 'a sync that changed nothing is no change');
  eq(C.dayStamp(edRow([Object.assign({}, ED_S1, { out: '2026-10-06T15:30:40-07:00' }), s2]), []), st0, 'seconds never count');
  ok(C.dayStamp(edRow([ES('s1', '07:00', '15:45', ED_S1.breaks), s2]), []) !== st0, 'Gusto moved the end since');
  ok(C.dayStamp(edRow([ES('s1', '07:00', '15:30', [EB('09:00', '09:10', 'rest'), EB('11:30', '12:00', 'rest')]), s2]), []) !== st0, 'Gusto relabelled a break');
  ok(C.dayStamp(edRow([ED_S1]), []) !== st0, 'a shift went');
  const wait = ED({ id: 'w1', times_status: 'pending', after: AFTER('07:30', '15:30') });
  ok(C.dayStamp(raw, [wait]) !== st0, 'someone else made a change since');
  ok(C.dayStamp(raw, [Object.assign({}, wait, { times_status: 'applied', times_applied_at: '2026-10-07T13:00:00Z' })]) !== C.dayStamp(raw, [wait]), 'a change went to Gusto since');
  eq(C.dayStamp(raw, [ED({ id: 'o1', day_id: 'other:day', times_status: 'pending' })]), st0, 'other days do not count');
  eq(C.dayStamp(null, []), '');
  const app = block('ts-app');
  const oe = appFn('openEditor'), sv = appFn('saveDayEdits'), rd = appFn('refreshDay');
  ok(/sb\.from\('ts_days'\)\.select\('\*'\)\.eq\('id', dayId\)/.test(rd) && /await fetchEdits\(date, date\)/.test(rd) && /if \(DEMO\) return \{ ok: true \};/.test(rd), 'one day: its row by id and its changes');
  ok(/await Promise\.all\(\[refreshDay\(dayId\), neighborDays\(dayRaw\(dayId\)\)\]\);/.test(oe) && /if \(tok !== edTok\) return;/.test(oe) && oe.indexOf('refreshDay(dayId)') < oe.indexOf('C.editorEntries(') && /E\.stamp = C\.dayStamp\(raw, editsFor\(dayId\)\);/.test(oe), 'the form is built after the read, and remembers the day it opened on');
  ok(/const fresh = await refreshDay\(k\);/.test(sv) && /C\.dayStamp\(raw, editsFor\(k\)\) !== E\.stamp/.test(sv) && sv.indexOf('await refreshDay(k)') < sv.indexOf('runEditOp('), 'Save reads the day again before it sends anything');
  ok(sv.includes('This day changed since you opened it. Reload it and try again.') && /E\.stale = fresh\.ok;/.test(sv) && /data-act="ed-reload">Reload this day</.test(appFn('editorBody')) && /case 'ed-reload': reloadEditor\(\); break;/.test(app), 'refused, in plain words, with a way to reload the day');
  ok(/Couldn't check this day for newer changes, so nothing was saved/.test(sv), 'a failed read sends nothing either');
  ok(/E\.stamp = C\.dayStamp\(dayRaw\(k\), editsFor\(k\)\);/.test(sv), 'what this form saved does not block its own retry');
  ok(/if \(E\.loading\) return h`<p class="faint ed-load" role="status">/.test(appFn('editorBody')) && /if \(E\.busy \|\| E\.loading\) return;/.test(sv), 'while the day loads: no form, no Save');
  ok(/return done;/.test(appFn('fetchEdits')), 'fetchEdits says whether it read');
});
check('the runs the page promises are the ones the LaunchAgent source fires at (checked on the Mac that has ~/gusto-sync)', () => {
  const f = path.join(os.homedir(), 'gusto-sync', 'launchd', 'com.wizardtrees.ts-edit-worker.plist');
  if (!fs.existsSync(f)) return;   // anywhere else: nothing to compare with
  const sci = (fs.readFileSync(f, 'utf8').match(/<key>StartCalendarInterval<\/key>\s*<array>([\s\S]*?)<\/array>/) || [])[1];
  ok(sci, 'StartCalendarInterval in ' + f);
  const runs = [...sci.matchAll(/<dict>\s*<key>Hour<\/key>\s*<integer>(\d+)<\/integer>\s*<key>Minute<\/key>\s*<integer>(\d+)<\/integer>\s*<\/dict>/g)].map(m => +m[1] * 60 + +m[2]);
  ok(runs.length === (sci.match(/<dict>/g) || []).length, 'every entry is one Hour and one Minute');
  eq(runs.sort((a, b) => a - b), C.EDIT_RUNS_PT, 'EDIT_RUNS_PT and the LaunchAgent');
});
check('the launch switch went on with the LaunchAgent (launched 2026-10-22); no ?beta switch any more', () => {
  const app = block('ts-app');
  ok(/const EDITS_FOR_MANAGERS = true;/.test(app), 'managers have Edit: the worker runs on its own at 5 AM and every hour from 7 AM to 7 PM');
  ok(/Turn it on in the SAME step that installs the LaunchAgent/.test(app), 'it says when it may go on');
  ok(!/\bBETA\b/.test(app) && !/QS\.has\('beta'\)/.test(app), 'no ?beta switch left over');
  ok(/edits: editsLoaded\(\)/.test(appFn('exportCsv')), 'the CSV marks changes whenever the board shows them, Edit or not');
  // what a manager may change is the server's call (ts_edit_submit); the page only hides Edit outside the window
  ok(/function canEditRow\(r\) \{ return editsOn\(\) && !!r && C\.canEditForRun\(r\.work_date, C\.rowTz\(r\), Date\.now\(\)\)/.test(app), 'Edit inside the current and previous pay period');
  if (SQL_EDITS) ok(/ts_can_view\(/.test(SQL_EDITS) && /grant execute on function public\.ts_edit_submit\([^)]*\) to authenticated/i.test(SQL_EDITS), 'ts_edit_submit is open to signed-in managers and checks who can see the day');
});
check('every promise of timing says 5 AM and every hour from 7 AM to 7 PM Pacific (8 AM and every hour from 10 AM to 10 PM Eastern), for start and end times too', () => {
  const app = block('ts-app');
  ok(/<p class="ed-copy">\$\{C\.editTimingText\(tz\)\} Times are \$\{C\.regionDef\(raw\.region\)\.tzName\}\.<\/p>/.test(appFn('editorBody')), 'the editor: when, on the row\'s clock, and the zone');
  ok(!/Deleting a shift goes to Gusto with the breaks/.test(src), 'a delete has no separate timing line (the editor\'s top line covers it)');
  ok(/<span class="flag epend">Pending<\/span><span>changed here, goes to Gusto at <span id="keyRuns">5 AM and every hour from 7 AM to 7 PM<\/span>; the row shows the change \(the pill reads Late if a run passed without it\)<\/span>/.test(markup), 'the Key (one grid cell for the words: the legend rows are display:contents)');
  ok(/if \(S\.pop === 'key'\) \$\('keyRuns'\)\.textContent = C\.editRunsText\(regionDef\(\)\.tz\);/.test(appFn('setPop')), 'the Key reads the region\'s clock (8 AM and every hour from 10 AM to 10 PM on New York)');
  ok(/Changes go to Gusto at 5 AM and every hour from 7 AM to 7 PM Pacific \(8 AM and every hour from 10 AM to 10 PM Eastern\)\. Start and end times and breaks go together\./.test(app), 'Admin > Edits says both clocks');
  ok(/<span id="edHintRuns">5 AM and every hour from 7 AM to 7 PM<\/span>/.test(markup), 'the first-use hint before it fills in');
  ok(!/5 AM, noon and 7 PM|8 AM, 3 PM and 10 PM/.test(markup) && !/at 5 AM, noon and 7 PM Pacific/.test(app), 'nothing on screen left of the three runs (Gianni 2026-11-07: hourly)');
  ok(!/\b(1|4|9) PM and (9 PM|midnight)\b/.test(src), 'nothing left of the old 1 PM and 9 PM runs');
  ok(/toast\(C\.saveMessage\(done, C\.nextEditRun\(Date\.now\(\), C\.rowTz\(raw\)\)\)\);/.test(appFn('saveDayEdits')) && /done\.push\(\{ op, edit: res\.edit \}\)/.test(appFn('saveDayEdits')), 'Save says when, on the row\'s clock, from what the server stored');
  ok(/Changes made here stay in this tab and never go to Gusto\./.test(markup), 'the demo bar says nothing reaches Gusto');
  ok(!/breaks task|Breaks go to Gusto|within minutes/.test(src.replace(block('ts-core'), '')), 'no copy left from the old two-speed plan');
  // the demo editor on a New York day and on a California day, as words
  const ny = demo.rows.find(r => r.region === 'NY');
  eq([C.editTimingText(C.rowTz(ny), NOW), C.regionDef(ny.region).tzName], ['Changes go to Gusto at 8 AM and every hour from 10 AM to 10 PM.', 'Eastern']);
});
check('a first-use hint for managers: one line, Got it closes it for good on this device, never for admins', () => {
  const app = block('ts-app');
  ok(/<div class="a2hs edhint no-print" id="edHint" role="note" hidden>/.test(markup) && /data-act="edhint-close">Got it</.test(markup), 'the note, hidden until wanted, never printed');
  const hint = markup.match(/<div class="a2hs edhint[\s\S]*?<\/div>/)[0].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  ok(hint.length < 130, 'one short line: ' + hint);   // was < 120; the hourly runs' words (Gianni 2026-11-07) are longer
  const rh = appFn('renderEdHint');
  ok(/edHintCan && editsOn\(\) && !!v && !v\.is_admin && !shut && \$\('a2hs'\)\.hidden && !S\.printing/.test(rh), 'managers only, only with an Edit button on screen, never beside the home-screen note');
  ok(/store\.get\('edHint', ''\) === 'closed'/.test(rh) && /C\.editRunsText\(regionDef\(\)\.tz\)/.test(rh), 'remembered; the runs on the region\'s clock');
  const cl = appFn('closeEdHint');
  ok(/edHintShut = true;/.test(cl) && /if \(!DEMO && !S\.viewer\) store\.set\('edHint', 'closed'\);/.test(cl), 'a demo or a preview never writes it');
  ok(/edHintCan = rows\.some\(canEditRow\); renderEdHint\(\);/.test(appFn('render')) && /case 'edhint-close': closeEdHint\(\); break;/.test(app), 'wired');
  ok(/case 'a2hs-close': \$\('a2hs'\)\.hidden = true; renderEdHint\(\); break;/.test(app), 'it can show once the home-screen note is closed');
});
check('overdue: a waiting part past its time reads Late, and the demo shows one on time and one late', () => {
  const late = demo.edits.filter(e => C.editLate(e, NOW)), onTime = demo.edits.filter(e => C.editStatus(e) === 'pending' && !C.editLate(e, NOW) && e.times_status === 'pending');
  ok(late.some(e => e.times_status === 'pending'), 'a late start and end in the demo');
  ok(onTime.length >= 1, 'a start and end still on time in the demo');
  // at any time of day (the runs are 5 AM and every hour from 7 AM to 7 PM Pacific, so "late" depends on the clock): one
  // late, the rest on time
  for (let i = 0; i < 48; i++) {
    const t = Date.parse(NOW) + i * 30 * 60000 + 7 * 60000, d = D.build(t), wait = d.edits.filter(e => C.editStatus(e) === 'pending');
    const lateN = wait.filter(e => C.editLate(e, t)).length;
    ok(lateN === 1 && wait.length - lateN >= 2, new Date(t).toISOString() + ': ' + lateN + ' late of ' + wait.length + ' waiting');
  }
});
check("today's open shift is read-only in the editor (Still working); a missed clock-out on a past day stays editable", () => {
  const tdy = '2026-10-21', at = t => '2026-10-21T' + t + ':00-07:00', now = Date.parse('2026-10-21T18:00:00Z');   // 11 AM Pacific
  const open = { id: 'o1', in: at('06:30'), out: null, span_min: 0, worked_min: 0, hours_only: false, breaks: [{ start: at('09:00'), end: at('09:10'), min: 10, kind: 'rest', paid: true, src: 'gusto' }] };
  const done = { id: 'o0', in: at('05:00'), out: at('06:00'), span_min: 60, worked_min: 60, hours_only: false, breaks: [] };
  const raw = C.normRow(Object.assign({}, edRow([]), { id: 'filifera:e1:' + tdy, work_date: tdy, shifts: [done, open], first_in: done.in, last_out: null, open: true }));
  const me = { email: 'm@wizardtrees.com', is_admin: false };
  const en = C.editorEntries(raw, raw, [], me, { today: tdy, now });
  eq(en.map(e => e.readonly || ''), ['', 'open'], 'the open shift only');
  ok(C.stillWorking(open, tdy, tdy, now) && !C.stillWorking(done, tdy, tdy, now), 'stillWorking');
  ok(C.stillWorking(Object.assign({}, open, { in: '2026-10-20T22:00:00-07:00' }), '2026-10-20', tdy, now), 'past midnight, started 13 h ago: still going');
  ok(!C.stillWorking(Object.assign({}, open, { in: '2026-10-20T07:00:00-07:00' }), '2026-10-20', tdy, now), 'yesterday 7 AM, still open: a missed clock-out');
  eq(C.editPlan(raw, en, { now }).ops, [], 'nothing to send for it');
  en[0].outT = '06:15';
  eq(C.editPlan(raw, en, { now }).ops.map(o => [o.shift_id, o.action]), [['o0', 'update']], "the day's other shifts still change");
  eq(C.entriesPreview(C.editorEntries(raw, raw, [], me, { today: tdy, now }), tdy, C.TZ), { worked: 60, paid: 10, unpaid: 0, incomplete: false }, 'the preview counts it as the board does');
  const past = C.editorEntries(edRow([ES('s1', '07:00', null, [EB('09:00', '09:10', 'rest')])]), null, [], me, { today: tdy, now });
  ok(past[0].readonly === undefined && past[0].wasOpen, "a past day's open shift: fill in the clock-out");
  const eh = appFn('entryHtml');
  ok(eh.includes('Still working: the end can be changed here after they clock out. A wrong start can be fixed now.'), 'the editor says why');
  ok(/data-act="punch-fix"/.test(eh) && /case 'punch-fix': closeEditor\(\); openPunch\(/.test(block('ts-app')), 'and offers Fix the start (Missed punch with the person and day filled in)');
  ok(/C\.editorEntries\(raw, boardRow\(raw\), editsFor\(dayId\), actor\(\), \{ today: rowToday\(raw\), now: Date\.now\(\), neighbors: rawNeighbors\(raw\),/.test(appFn('openEditor')), "on the row's own clock");
});
check('history keeps replaced changes (muted, naming the change that replaced them) and shows the reason on a phone too', () => {
  const raw = edRow([ED_S1]);
  const ctx = (id, at, email) => ({ email: email || 'm@wizardtrees.com', now: at, today: '2026-10-07', id });
  const a = C.submitEdit([], raw, { shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]), note: 'late bus' }, ctx('h1', '2026-10-07T16:00:00Z'));
  const b = C.submitEdit(a.edits, raw, { shift_id: 's1', action: 'update', after: AFTER('07:45', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) }, ctx('h2', '2026-10-07T17:05:00Z', 'b@wizardtrees.com'));
  const old = b.edits.find(e => e.id === 'h1');
  eq([C.editStatus(old), C.editShownStatus(old, C.replacedEdits(b.edits))], ['cancelled', 'replaced'], 'replaced, not cancelled');
  eq(C.replacedBy(old, b.edits).id, 'h2');
  eq(C.replacedBy(b.edit, b.edits), null, 'the latest replaced nothing');
  eq(C.editPartLines(old, C.TZ, '2026-10-07T17:10:00Z', C.replacedBy(old, b.edits)), ["Replaced by b@wizardtrees.com's change, Oct 7, 10:05 AM"]);
  const byUser = C.cancelEdit(a.edits, 'h1', { email: 'm@wizardtrees.com', now: '2026-10-07T16:30:00Z' }).edit;
  eq(C.editShownStatus(byUser, new Set()), 'cancelled', 'cancelled by its maker stays Cancelled');
  const app = block('ts-app');
  ok(!/superseded/.test(appFn('histItems')), 'no edit of the day is left out');
  ok(/C\.replacedBy\(e, editsFor\(e\.day_id\)\)/.test(appFn('edLines')) && /st === 'replaced' && !e\.cancelled_at/.test(appFn('edLines')), 'one way to word it, in the editor, the phone card and Admin');
  for (const fn of ['histList', 'editorHistory', 'editAdminRow']) ok(/edLines\(e, /.test(appFn(fn)), fn + ' uses edLines');
  ok(/oldEdit\(st\) \? ' old' : ''/.test(appFn('histList')) && /oldEdit\(st\) \? h` class="old"` : ''/.test(appFn('editorHistory')) && /\.ed-hist li\.old\{color:var\(--muted\)\}/.test(src), 'muted');
  ok(/C\.editReason\(e\) \? \['Reason: ' \+ e\.note\] : \[\]/.test(appFn('histList')), 'the phone card shows the reason (a note\'s text is the change itself)');
});
check('the CSV marks a day showing a change Gusto does not have yet, in a last column', () => {
  const r = edRow([ED_S1]);
  const pend = OV(r, [ED({ times_status: 'pending', after: AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) })]);
  const att = OV(edRow([ED_S1], { id: 'filifera:e2:2026-10-06', employee_uuid: 'e2', employee_name: 'Test Other' }), [ED({ day_id: 'filifera:e2:2026-10-06', times_status: 'conflict', after: AFTER('07:30', '15:30') })]);
  const lines = C.buildCsv([pend, att, edRow([ED_S1], { id: 'filifera:e3:2026-10-06', employee_uuid: 'e3', employee_name: 'Test Plain' })], { edits: true }).trim().split('\r\n');
  eq(lines[0].split(',').slice(-2), ['Flags', 'Change made here']);
  eq(lines.slice(1).map(l => [l.split(',')[3], l.split(',').pop()]), [['Test Edit', 'pending'], ['Test Other', 'needs a look'], ['Test Plain', '']]);
  eq(C.buildCsv([pend]).split('\r\n')[0], C.CSV_COLUMNS.join(','), 'without ts_edits the columns are as before');
  eq(C.csvEditCell(Object.assign({}, r, { edit: { pending: [1], attention: [1] } })), 'pending; needs a look');
});
check('only the time that moved is tinted; a break typed before a day shift starts is outside it (not "ends before it starts")', () => {
  const r = edRow([ES('s1', '07:00', null, [EB('09:00', '09:10', 'rest')])], { reg_min: null });
  const filled = OV(r, [ED({ times_status: 'pending', after: AFTER('07:00', '15:00', [['09:00', '09:10', 'rest']]) })]);
  eq([filled.shifts[0].edited.in, filled.shifts[0].edited.out], [false, true], 'a missed clock-out filled in: the start stays plain');
  eq(C.shiftParts(filled).map(p => [p.edIn, p.edOut]), [[false, true]]);
  const add = OV(edRow([ED_S1]), [ED({ id: 'a1', shift_id: null, action: 'add', before: null, after: AFTER('16:00', '18:00'), times_status: 'pending' })]);
  eq([add.shifts[1].edited.in, add.shifts[1].edited.out], [true, true], 'an added shift: both');
  ok(/s\.edited && s\.edited\[k\]/.test(appFn('inOutCells')) && /ed\(s, 'in'\)/.test(appFn('inOutCells')) && /ed\(s, 'out'\)/.test(appFn('inOutCells')), 'the table tints In and Out apart');
  // a 7:00 to 15:30 shift: a 6:55 break stays on its day, so it reads as outside the shift
  const en = C.entryOf(ED_S1, C.TZ);
  en.breaks.push({ startT: '06:55', endT: '07:00', kind: 'rest', orig: null });
  const a = C.entryAfter(en, '2026-10-06', C.TZ);
  eq([a.breaks[2].start, a.breaks[2].end], [EP('06:55'), EP('07:00')]);
  eq(codes(C.validateAfter(a, { tz: C.TZ, date: '2026-10-06' })), ['brk_outside']);
  // past midnight: a break in the after-midnight part goes to the next day (one across midnight too); one
  // typed before the start stays on its day, outside the shift
  const night = Object.assign(C.newEntry('n'), { inT: '22:00', outT: '06:00', breaks: [{ startT: '23:50', endT: '00:10', kind: 'rest' }, { startT: '03:00', endT: '03:30', kind: 'meal' }] });
  const na = C.entryAfter(night, '2026-10-06', C.TZ);
  eq(na.breaks.map(b => [b.start, b.end]), [['2026-10-06T23:50:00-07:00', '2026-10-07T00:10:00-07:00'], ['2026-10-07T03:00:00-07:00', '2026-10-07T03:30:00-07:00']]);
  eq(codes(C.validateAfter(na, { tz: C.TZ, date: '2026-10-06' })), []);
  night.breaks.push({ startT: '21:50', endT: '22:00', kind: 'rest' });
  const nb = C.entryAfter(night, '2026-10-06', C.TZ);
  eq([nb.breaks[2].start, nb.breaks[2].end], [EP('21:50'), EP('22:00')]);
  eq(codes(C.validateAfter(nb, { tz: C.TZ, date: '2026-10-06' })), ['brk_outside']);
});
check('after Save the row\'s Edit button gets the focus back; a reason alone keeps the editor open and says why', () => {
  const ce = appFn('closeEditor');
  ok(/const to = b && b\.isConnected \? b : addBackTarget\(b\) \|\| rowEditTarget\(k\);/.test(ce) && /const k = E\.rowId;/.test(ce), 'focus goes back to the day\'s new Edit button (a header\'s + Add time: its redrawn one, section 28)');
  ok(/x\.dataset\.k === k && x\.getClientRects\(\)\.length/.test(appFn('rowEditTarget')) && /details\[data-k\]/.test(appFn('rowEditTarget')), 'on a phone, the card when its detail is closed');
  const sv = appFn('saveDayEdits');
  ok(sv.includes('A reason needs a change to go with it: change a time or a break, or clear the reason.') && sv.indexOf('A reason needs') < sv.indexOf("toast('Nothing changed')"), 'a reason alone is not thrown away silently');
  ok(/<th>By <span class="faint">\(Pacific time\)<\/span><\/th>/.test(appFn('editsAdminHtml')) && /C\.stampText\(e\.created_at, C\.TZ\)/.test(appFn('editAdminRow')), 'Admin > Edits: when each change was made, all in Pacific');
});

// ---------------------------------------------------------------------------------------------
// 15. the editor's Breaks line, a filled-in "+ Add break" and "Add missing breaks" (Gianni 2026-10-21:
//     "auto-generate a start end time that makes sense given the shift" and "show what kinds of breaks
//     are missing"). Synthetic rows only.
// ---------------------------------------------------------------------------------------------
const BK_ME = { email: 'm@wizardtrees.com', is_admin: true }, BK_NOW = Date.parse('2026-10-21T18:00:00Z');
const bkCtx = r => ({ date: r.work_date, tz: C.rowTz(r), company: r.company, region: r.region });
const bkEntries = r => C.editorEntries(r, r, [], BK_ME, { today: '2026-10-21', now: BK_NOW });
const bkStatus = (shifts, extra) => { const r = edRow(shifts, extra); return C.editorBreakStatus(bkEntries(r), bkCtx(r)); };
const BK_NY = { id: 'wtny:e1:2026-10-06', company: 'wtny', region: 'NY' };
const NE = (inT, outT, brks, key) => Object.assign(C.newEntry(key || 'n'), { inT, outT, breaks: (brks || []).map(([s, e, k]) => ({ startT: s, endT: e, kind: k, orig: null })) });
const CTX_F = { date: '2026-10-06', tz: C.TZ, company: 'filifera', region: 'CA' };
const CTX_NY = { date: '2026-10-06', tz: 'America/New_York', company: 'wtny', region: 'NY' };
const sug = (ents, key, c) => { const b = C.suggestBreak(ents, key || ents[0].key, c || CTX_F); return [b.startT, b.endT, b.kind]; };
const applyAdds = (ents, c) => { const adds = C.missingBreakAdds(ents, c || CTX_F); for (const a of adds) ents.find(e => e.key === a.key).breaks.push(a.brk); return adds; };
check('Extend meal previews the time cost, edits only the selected end, and can undo without a save', () => {
  const raw = edRow([ES('s1', '09:13', '15:04', [EB('11:36', '11:51', 'rest'), EB('13:13', '13:39', 'meal')])], { company: 'slane' });
  const E = { entries: bkEntries(raw) }, en = E.entries[0], original = C.entryKey(en);
  const form = vm.runInNewContext(['edCtx', 'edEntry', 'breakLineHtml', 'edExtend'].map(appFn).join('\n') + '\n({breakLineHtml, edExtend})',
    { C, E, h: C.h, dayRaw: () => raw, renderEditor() {}, $: () => ({ querySelector: () => null }) });
  const html = () => String(form.breakLineHtml(raw, C.TZ));
  ok(html().includes('Extend meal to 30 min') && html().includes('1:13 PM to 1:43 PM') && html().includes('Paid time decreases by 4 min'));
  eq(C.entryKey(en), original, 'preview is read only');
  E.stale = true; form.edExtend(en.key, 1, '13:43');
  ok(!html().includes('ed-extend') && C.entryKey(en) === original, 'stale days have no shortcut');
  E.stale = false; form.edExtend(en.key, 1, '13:42');
  eq(C.entryKey(en), original, 'ignores an obsolete suggestion');
  form.edExtend(en.key, 1, '13:43');
  eq(C.entriesPreview(E.entries, raw.work_date, C.TZ), { worked: 321, paid: 15, unpaid: 30, incomplete: false });
  ok(html().includes('Undo extension') && !html().includes('Meal under'));
  const plan = C.editPlan(raw, E.entries, { now: BK_NOW });
  eq(plan.ops.length, 1);
  eq(plan.ops[0].after, C.shiftSnap(ES('s1', '09:13', '15:04', [EB('11:36', '11:51', 'rest'), EB('13:13', '13:43', 'meal')])), 'no extra break or draft metadata');
  form.edExtend(en.key, 1, '13:39');
  eq([C.entryKey(en), C.editPlan(raw, E.entries, { now: BK_NOW }).ops], [original, []]);
});
check('Extend rest uses company length, leaves paid minutes intact and honors region and edit restrictions', () => {
  for (const [company, min] of Object.entries({ imperial: 10, filifera: 15, slane: 15, wafgus: 15 })) {
    const en = NE('07:00', '12:00', [['09:00', '09:07', 'rest']]);
    const ctx = { ...CTX_F, company }, [x] = C.breakExtensions([en], ctx);
    eq([x.i, x.min, x.endT, x.why], [0, min, '09:' + min, '']);
    en.breaks[0].endT = x.endT;
    eq(C.entriesPreview([en], ctx.date, ctx.tz), { worked: 300, paid: min, unpaid: 0, incomplete: false });
    eq(C.breakExtensions([en], ctx), []);
  }
  const day = NE('07:00', '15:30', [['09:00', '09:08', 'rest'], ['12:00', '12:25', 'meal']]);
  eq(C.breakExtensions([day], CTX_NY).map(x => [x.kind, x.endT]), [['meal', '12:30']]);
  eq(C.breakExtensions([{ ...day, outT: '13:00' }], CTX_NY), [], 'no NY meal flag');
  for (const skip of [{ readonly: 'open' }, { readonly: 'sent' }, { del: true }, { split: {} }, { outT: '' }])
    eq(C.breakExtensions([{ ...day, ...skip }], CTX_F), []);
  eq(C.breakExtensions([day], { ...CTX_F, away: true }), []);
  eq(C.breakExtensions([day], CTX_F).map(x => x.i), [0, 1], 'two independent options');
  const typical = NE('07:00', '12:00', [['10:00', '10:12', 'rest']]);
  eq(C.breakExtensions([typical], CTX_F)[0].endT, '10:15', 'site length can exceed the flag threshold');
  eq(C.breakExtensions([typical], { ...CTX_F, company: 'imperial' }), [], 'never shorten a longer break');
});
check('Extend break respects shift endpoints, other breaks, Gusto seconds and midnight', () => {
  const offer = (end, next) => C.breakExtensions([NE('09:00', end, [['12:00', '12:22', 'meal'], ...next])], CTX_F)[0];
  ok(offer('12:29', []).why.includes('outside'));
  ok(offer('15:30', [['12:29', '12:44', 'rest']]).why.includes('overlap'));
  eq(offer('12:30', []).why, '', 'may end at clock out');
  const en = NE('08:00', '15:30', [['10:17', '10:25', 'rest'], ['10:00', '10:17', 'rest']]);
  en.breaks[0].orig = { start: EP('10:17').replace(':00-', ':23-') };
  en.breaks[1].orig = { end: EP('10:17').replace(':00-', ':19-') };
  ok(C.breakExtensions([en], CTX_F)[0].why.includes('overlap'), 'minute sent to Gusto would hit preceding seconds');
  en.breaks.pop();
  const x = C.breakExtensions([en], CTX_F)[0];
  eq([x.endT, x.why], ['10:32', '']);
  en.breaks[0].endT = x.endT;
  eq(C.entryAfter(en, CTX_F.date, C.TZ).breaks[0].start, en.breaks[0].orig.start);
  const night = NE('19:00', '01:00', [['23:40', '23:59', 'meal']]);
  eq(C.breakExtensions([night], CTX_F)[0].endT, '00:10');
  night.breaks[0].endT = '00:10';
  const resolved = C.entryAfter(night, CTX_F.date, C.TZ).breaks;
  eq([C.breakLenText(resolved[0], C.TZ), C.breaksTotalText(resolved, C.TZ)], ['30 min', 'Total 30 min unpaid']);
  const tiny = NE('08:00', '12:00', [['09:00', '09:00', 'rest']]);
  eq(C.breakExtensions([tiny], CTX_F), [], 'empty interval');
  tiny.breaks[0].orig = { end: EP('09:00').replace(':00-', ':35-') };
  eq(C.breakExtensions([tiny], CTX_F)[0].endT, '09:15', 'a real punch under one minute');
});
let bkSeed = 20261021;
const bkRnd = k => { bkSeed = (bkSeed * 1103515245 + 12345) % 2147483648; return Math.floor(bkSeed / 2147483648 * k); };
const hm = m => String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, '0') + ':' + String(((m % 60) + 60) % 60).padStart(2, '0');
// a made-up day as editor entries: 1 to 3 shifts (some past midnight), each with 0 to 3 breaks inside it
function bkDay() {
  const ents = [];
  let t = bkRnd(1200);
  for (let k = 1 + bkRnd(3); k > 0 && t < 1430; k--) {
    const len = Math.min(20 + bkRnd(720), 1430 - t + (ents.length ? 0 : 600)), brks = [];
    let b = t + 20 + bkRnd(150);
    for (let j = bkRnd(4); j > 0; j--) {
      const bl = [5, 10, 15, 20, 25, 30, 45][bkRnd(7)];
      if (b + bl > t + len) break;
      brks.push([hm(b), hm(b + bl), bkRnd(2) ? 'rest' : 'meal']);
      b += bl + 20 + bkRnd(150);
    }
    ents.push(NE(hm(t), hm(t + len), brks, 'f' + ents.length));
    t += len + [5, 20, 29, 30, 45][bkRnd(5)];
  }
  return ents;
}

check("the Breaks line uses the board's own rules: on every demo day and 600 made-up days it lists exactly the board's break flags", () => {
  eq([...C.BREAK_NEED_CODES].sort(), ['few_rest', 'late_meal', 'no_meal', 'no_second_meal', 'short_meal', 'short_rest']);
  const BC = new Set(C.BREAK_NEED_CODES);
  let n = 0;
  for (const r0 of demo.rows) {
    const r = C.normRow(r0);
    if (r.hours_only || r.shifts.some(s => !s.out)) continue;
    const want = r.flags.map(f => f.code).filter(c => BC.has(c)).sort();
    eq(C.missingBreaks(r.shifts, r.company, r.region, C.rowTz(r)).map(i => i.code).sort(), want, r.id);
    const st = C.editorBreakStatus(bkEntries(r), bkCtx(r));
    eq([st.state, st.items.map(i => i.code).sort()], [want.length ? 'missing' : 'ok', want], r.id + ' through the editor');
    n++;
  }
  ok(n > 200 && demo.rows.some(r => r.region === 'NY'), 'demo days checked: ' + n);
  // made-up days, rebuilt the way the board rebuilds an edited day, against dayFlags itself
  for (let i = 0; i < 600; i++) {
    const company = ['filifera', 'slane', 'wafgus', 'imperial', 'wtny'][bkRnd(5)], region = C.regionOfCompany(company), tz = C.rowTz({ company, region });
    const c = { date: '2026-10-06', tz, company, region };
    const d = C.entriesShifts(bkDay(), c.date, tz);
    const day = { company, region, work_date: c.date, shifts: d.shifts, worked_min: d.shifts.reduce((a, s) => a + s.worked_min, 0), hours_only: false, gusto_total_min: null, span_min: 0 };
    const want = C.dayFlags(day, '2026-10-21').map(f => f.code).filter(x => BC.has(x)).sort();
    eq(C.missingBreaks(d.shifts, company, region, tz).map(x => x.code).sort(), want, 'made-up day ' + i + ' (' + company + ')');
  }
  eq(C.missingBreaks([], 'filifera', 'CA'), [], 'no shifts');
  eq(C.missingBreaks([Object.assign(ES('h1', '00:00', '23:59'), { hours_only: true, worked_min: 600 })], 'filifera', 'CA'), [], 'hours entered: nothing to check');
});
check('the Breaks line in words: what is missing (the meal by its deadline), what to fix, complete, still clocked in', () => {
  const t = (shifts, extra) => { const s = bkStatus(shifts, extra); return [s.tone, s.text]; };
  eq(t([ES('s1', '07:00', '15:30')]), ['warn', 'Missing: an unpaid 30-min meal by 12:00 PM · 2 paid 15-min rests']);
  eq(t([ED_S1]), ['warn', 'Missing: 1 more paid 15-min rest']);
  eq(t([ES('s1', '07:00', '15:30', [EB('09:00', '09:15', 'rest'), EB('11:30', '12:00', 'meal'), EB('13:30', '13:45', 'rest')])]), ['ok', 'Breaks look complete']);
  eq(t([ES('s1', '07:00', '15:30', [EB('09:00', '09:15', 'rest'), EB('12:30', '13:00', 'meal'), EB('14:00', '14:15', 'rest')])])[1], 'Meal starts too late: start it by 12:00 PM');
  eq(t([ES('s1', '07:00', '15:30', [EB('09:00', '09:05', 'rest'), EB('11:00', '11:20', 'meal'), EB('13:00', '13:15', 'rest')])])[1], 'Meal under 30 min · Rest under 10 min');
  eq(t([ES('s1', '06:00', '18:30')])[1], 'Missing: an unpaid 30-min meal by 11:00 AM · a second unpaid 30-min meal · 3 paid 15-min rests');
  eq(t([ES('s1', '07:00', '15:30')], { id: 'imperial:e1:2026-10-06', company: 'imperial' })[1], 'Missing: an unpaid 30-min meal by 12:00 PM · 2 paid 10-min rests', 'Imperial rests are 10 min');
  eq(t([ES('s1', '07:00', '11:00'), ES('s2', '11:30', '16:00')])[1], 'Missing: 2 paid 15-min rests', '30 min off the clock is the meal');
  eq(t([ES('s1', '07:00', '11:00'), ES('s2', '11:15', '16:00')])[1], 'Missing: an unpaid 30-min meal by 12:15 PM · 2 paid 15-min rests', 'a 15-min gap is not, and the deadline counts time on the clock only');
  eq(t([ES('s1', '07:00', '10:00')]), ['ok', 'Breaks look complete'], 'a short day needs none');
  // New York: a 30-min meal over 6 hours, no rests (Pacific 05:00 is 8:00 AM Eastern)
  eq(t([ES('s1', '05:00', '13:30')], BK_NY), ['warn', 'Missing: an unpaid 30-min meal (over 6 hours worked)']);
  eq(t([ES('s1', '05:00', '11:00')], BK_NY), ['ok', 'Breaks look complete'], '6 hours exactly');
  eq(t([ES('s1', '05:00', '13:30', [EB('09:00', '09:20', 'meal')])], BK_NY)[1], 'Meal under 30 min');
  eq(t([ES('s1', '05:00', '13:30', [EB('09:00', '09:30', 'meal')])], BK_NY)[1], 'Breaks look complete');
  ok(!/rest/i.test(t([ES('s1', '05:00', '15:30')], BK_NY)[1]), 'never a rest in New York');
  // still clocked in, a shift without times, hours entered, no shifts
  const tdy = '2026-10-21', at = x => tdy + 'T' + x + ':00-07:00';
  const open = C.normRow(Object.assign({}, edRow([]), { id: 'filifera:e1:' + tdy, work_date: tdy, open: true,
    shifts: [{ id: 'o1', in: at('06:30'), out: null, span_min: 0, worked_min: 0, hours_only: false, breaks: [] }] }));
  const os = C.editorBreakStatus(bkEntries(open), bkCtx(open));
  eq([os.state, os.tone, os.text], ['open', 'info', 'Breaks are checked after they clock out']);
  const blank = bkEntries(edRow([ED_S1])); blank.push(C.newEntry('nb'));
  eq(C.editorBreakStatus(blank, CTX_F).text, 'Breaks are checked once each shift has a start and an end');
  const he = edRow([Object.assign(ES('h1', '00:00', '23:59'), { hours_only: true, worked_min: 480, span_min: 480 })], { hours_only: true });
  eq([C.editorBreakStatus(bkEntries(he), bkCtx(he)).state, C.editorBreakStatus(bkEntries(he), bkCtx(he)).text], ['hours', '']);
  eq(C.editorBreakStatus([], CTX_F).text, '');
  // live: the day as edited, deleted shifts left out
  const en = bkEntries(edRow([ED_S1]));
  en[0].outT = '12:00';
  eq(C.editorBreakStatus(en, CTX_F).text, 'Breaks look complete', '5 hours less the meal needs one rest');
  en[0].outT = '15:30'; en[0].breaks.push({ startT: '13:30', endT: '13:45', kind: 'rest', orig: null });
  eq(C.editorBreakStatus(en, CTX_F).text, 'Breaks look complete');
  en[0].breaks[1].kind = 'rest';
  eq(C.editorBreakStatus(en, CTX_F).text, 'Missing: an unpaid 30-min meal by 12:00 PM', 'a meal changed to a paid rest');
  en[0].del = true;
  eq(C.editorBreakStatus(en, CTX_F).text, '', 'every shift deleted: no line');
  ok(!src.includes('—'), 'no em dashes');
});
check('+ Add break comes filled in: a missing meal about 4 hours in (1 to 5 hours, by the deadline), else a paid rest of the company length mid-stretch; inside the shift, never over a break', () => {
  eq(sug([NE('07:00', '15:30')]), ['11:00', '11:30', 'meal'], 'a meal 4 hours in');
  eq(sug([NE('07:00', '11:30')]), ['09:10', '09:25', 'rest'], 'no meal needed: a 15-min rest in the middle');
  eq(sug([NE('07:00', '11:30')], null, Object.assign({}, CTX_F, { company: 'imperial' })), ['09:10', '09:20', 'rest'], 'Imperial: 10 min');
  eq(sug(bkEntries(edRow([ED_S1]))), ['13:40', '13:55', 'rest'], 'the longest stretch, 12:00 to 3:30');
  // the next free slot, a minute clear of the rest (Gusto has not been seen to take two breaks edge to edge), on a 5-minute mark
  eq(sug([NE('07:00', '15:30', [['10:55', '11:10', 'rest']])]), ['11:15', '11:45', 'meal'], 'over a break: the next free slot');
  eq(sug([NE('07:00', '15:30', [['10:50', '12:00', 'rest']])]), ['10:15', '10:45', 'meal'], 'never past the 5-hour mark: earlier instead (a minute clear of the rest)');
  eq(sug([NE('06:00', '18:30', [['10:00', '10:30', 'meal']])]), ['14:30', '15:00', 'meal'], 'a second meal 4 hours after the first');
  eq(sug([NE('07:00', '09:00', null, 'a'), NE('09:15', '15:00', null, 'b')], 'b'), ['12:15', '12:45', 'meal'], 'by the day\'s deadline (5 hours on the clock), before 4 hours into this shift');
  eq(sug([NE('07:00', '15:30', [['09:00', '09:15', 'rest'], ['11:30', '12:00', 'meal'], ['13:30', '13:45', 'rest']])]), ['10:15', '10:30', 'rest'], 'complete: another rest the same way (the middle of 9:15 to 11:30)');
  // the clock-in's seconds: the break never starts before it
  const sec = C.entryOf({ id: 's9', in: '2026-10-06T07:02:30-07:00', out: '2026-10-06T15:31:10-07:00', breaks: [] }, C.TZ);
  sec.key = 'k9';
  eq(sug([sec]), ['11:05', '11:35', 'meal'], 'on a 5-minute mark');
  // tiny, zero-length and blank shifts never fail
  eq(sug([NE('07:00', '07:20')]), ['07:00', '07:10', 'rest'], 'under 30 min: a 10-min rest at the start');
  eq(sug([NE('07:00', '07:00')]), ['07:00', '07:10', 'rest'], 'zero length');
  eq(sug([NE('', '')]), ['', '', 'rest'], 'no times yet: blank, as before');
  eq(sug([NE('07:00', '')]), ['', '', 'rest'], 'no end yet');
  // New York: the meal the same way, a 10-min rest otherwise; past midnight on the next day
  eq(sug([NE('08:00', '16:30')], null, CTX_NY), ['12:00', '12:30', 'meal']);
  eq(sug([NE('08:00', '12:00')], null, CTX_NY), ['09:55', '10:05', 'rest']);
  eq(sug([NE('22:00', '06:30')]), ['02:00', '02:30', 'meal'], 'past midnight');
  // pure: the entries are never changed
  const ents = [NE('07:00', '15:30')]; sug(ents); C.missingBreakAdds(ents, CTX_F);
  eq(ents[0].breaks.length, 0, 'nothing added by asking');
  // made-up shifts: the break fits inside, never overlaps, and a meal keeps to its window when it can
  for (let i = 0; i < 400; i++) {
    const day = bkDay(), en = day[bkRnd(day.length)];
    const b = C.suggestBreak(day, en.key, CTX_F);
    const sm = C.entryAfter(en, '2026-10-06', C.TZ), span = (Date.parse(sm.out) - Date.parse(sm.in)) / 60000;
    en.breaks.push(b);
    const errs = C.validateAfter(C.entryAfter(en, '2026-10-06', C.TZ), { tz: C.TZ, date: '2026-10-06' }).filter(e => e.brk === en.breaks.length - 1 || e.code === 'brk_overlap');
    if (span > 0 && b.startT) eq(errs.map(e => e.code), [], 'made-up day ' + i + ': ' + J([en.inT, en.outT, en.breaks]));
    if (span > 0 && !b.startT) { const sm = C.entryAfter(Object.assign({}, en, { breaks: en.breaks.slice(0, -1) }), '2026-10-06', C.TZ);
      ok(!C.freeStretches(Date.parse(sm.in) / 60000, Date.parse(sm.out) / 60000, sm.breaks.map(x => [Date.parse(x.start) / 60000, Date.parse(x.end) / 60000])).some(g => g[1] - g[0] >= 1), 'made-up day ' + i + ': blank only on a full shift'); }
    if (b.kind === 'meal' && span >= 330) {
      const st = C.parseHhmm(b.startT), inM = C.parseHhmm(en.inT), off = ((st - inM) % 1440 + 1440) % 1440;
      ok(off >= 60 || en.breaks.length > 1, 'made-up day ' + i + ': a meal under 1 hour in ' + J([en.inT, b]));
    }
  }
});
check('Add missing breaks: every missing meal and rest in one tap, placed the same way, only on shifts that can change; the day then reads complete', () => {
  const day = [NE('07:00', '15:30')];
  eq(applyAdds(day).map(a => [a.brk.startT, a.brk.endT, a.brk.kind]), [['08:55', '09:10', 'rest'], ['11:00', '11:30', 'meal'], ['13:25', '13:40', 'rest']], 'in time order');
  eq(C.editorBreakStatus(day, CTX_F).state, 'ok');
  eq(C.missingBreakAdds(day, CTX_F), [], 'complete: nothing to add');
  const long = [NE('06:00', '18:30')];
  eq(applyAdds(long).map(a => a.brk.kind), ['rest', 'meal', 'rest', 'meal', 'rest']);
  eq(C.editorBreakStatus(long, CTX_F).state, 'ok', '12.5 hours: two meals, three rests');
  const night = [NE('22:00', '06:30')];
  applyAdds(night);
  eq([C.editorBreakStatus(night, CTX_F).state, codes(C.validateAfter(C.entryAfter(night[0], '2026-10-06', C.TZ), { tz: C.TZ, date: '2026-10-06' }))], ['ok', []], 'past midnight');
  const two = [NE('07:00', '11:00', null, 'a'), NE('11:15', '16:00', null, 'b')];
  const ta = applyAdds(two);
  eq(ta.filter(a => a.brk.kind === 'meal').map(a => [a.key, a.brk.startT]), [['b', '12:15']], 'the meal on the shift its deadline falls in');
  eq(C.editorBreakStatus(two, CTX_F).state, 'ok');
  const ro = [NE('07:00', '15:30', null, 'a'), NE('16:00', '18:00', null, 'b')]; ro[0].readonly = 'sent';
  ok(applyAdds(ro).every(a => a.key === 'b'), 'never on a shift that cannot change');
  const ny = [NE('08:00', '16:30')];
  eq(applyAdds(ny, CTX_NY).map(a => [a.brk.startT, a.brk.endT, a.brk.kind]), [['12:00', '12:30', 'meal']], 'New York: the meal only');
  eq(C.editorBreakStatus(ny, CTX_NY).state, 'ok');
  // made-up days: what is added is valid and never overlaps, and nothing addable is left unless a shift is full
  for (let i = 0; i < 300; i++) {
    const d = bkDay(), adds = applyAdds(d);
    for (const en of d) eq(codes(C.validateAfter(C.entryAfter(en, '2026-10-06', C.TZ), { tz: C.TZ, date: '2026-10-06' })), [], 'made-up day ' + i + ' ' + J(d.map(e => [e.inT, e.outT, e.breaks.map(b => [b.startT, b.endT, b.kind])])));
    const left = C.editorBreakStatus(d, CTX_F).items.filter(x => C.BREAK_ADD_CODES.includes(x.code));
    ok(!left.length || d.some(en => en.breaks.length >= C.EDIT_RULES.maxBreaks), 'made-up day ' + i + ' still missing ' + J(left) + ' after ' + adds.length);
  }
});
check('the Missing line lists what to add once the needed meals are in (a meal is 30 min less worked), the same as Add missing breaks adds', () => {
  const tx = (ents, c) => C.editorBreakStatus(ents, c || CTX_F).text, cs = (ents, c) => C.editorBreakStatus(ents, c || CTX_F).items.map(i => i.code);
  const d1 = [NE('07:00', '13:30')];
  eq(tx(d1), 'Missing: an unpaid 30-min meal by 12:00 PM · a paid 15-min rest', '6.5 hours: 6 once the meal is in, one rest');
  eq(cs(d1), ['no_meal', 'few_rest'], "the board's codes stay");
  eq(applyAdds(d1).length, 2); eq(tx(d1), 'Breaks look complete');
  eq(tx([NE('07:00', '13:15')]), 'Missing: an unpaid 30-min meal by 12:00 PM · a paid 15-min rest');
  const d2 = [NE('07:00', '17:15')];
  eq(tx(d2), 'Missing: an unpaid 30-min meal by 12:00 PM · 2 paid 15-min rests', '10.25 hours: under 10 once the meal is in, no second meal');
  eq(cs(d2), ['no_meal', 'no_second_meal', 'few_rest']);
  eq(applyAdds(d2).length, 3); eq(tx(d2), 'Breaks look complete');
  const d3 = [NE('07:00', '19:30', [['09:00', '09:15', 'rest'], ['15:00', '15:15', 'rest']])];
  eq(tx(d3), 'Missing: an unpaid 30-min meal by 12:00 PM · a second unpaid 30-min meal · 1 more paid 15-min rest');
  // made-up days: the line's counts are exactly what the one tap adds, and the day then reads complete
  for (let i = 0; i < 300; i++) {
    const company = ['filifera', 'imperial', 'wtny'][bkRnd(3)], region = C.regionOfCompany(company), c = { date: '2026-10-06', tz: C.rowTz({ company, region }), company, region };
    const d = bkDay(), want = C.editorBreakStatus(d, c).items.reduce((a, x) => a + x.add, 0), adds = applyAdds(d, c);
    if (d.some(en => en.breaks.length >= C.EDIT_RULES.maxBreaks)) continue;
    eq([adds.length, C.editorBreakStatus(d, c).items.filter(x => x.add > 0)], [want, []], 'made-up day ' + i + ' ' + J(d.map(e => [e.inT, e.outT, e.breaks.map(b => [b.startT, b.endT, b.kind])])));
  }
});
check('a meal that starts too late gets an on-time one when that is the fix; meals leave work after them and go on the right shift', () => {
  const tx = ents => C.editorBreakStatus(ents, CTX_F).text;
  // a late meal on a day that also needs a second: one meal by the deadline covers both
  const l1 = [NE('07:00', '18:00', [['13:00', '13:30', 'meal']])];
  eq(tx(l1), 'Missing: an unpaid 30-min meal by 12:00 PM (the 1:00 PM meal starts too late) · 2 paid 15-min rests');
  eq(sug(l1), ['11:00', '11:30', 'meal'], '+ Add break: the on-time meal');
  eq(applyAdds(l1).map(a => [a.brk.startT, a.brk.kind]), [['08:55', 'rest'], ['11:00', 'meal'], ['15:40', 'rest']]);
  eq(tx(l1), 'Breaks look complete');
  // the late one is time off the clock between shifts: nothing to move, so a meal on the first shift
  const l2 = [NE('06:00', '12:00', null, 'a'), NE('12:45', '14:45', null, 'b')];
  eq(tx(l2), 'Missing: an unpaid 30-min meal by 11:00 AM (the 12:00 PM time off the clock starts too late) · 2 paid 15-min rests');
  eq(sug(l2, 'a'), ['10:00', '10:30', 'meal']);
  eq(sug(l2, 'b'), ['13:40', '13:55', 'rest'], 'Shift 2 starts after the deadline: a rest');
  eq(applyAdds(l2).filter(a => a.brk.kind === 'meal').map(a => [a.key, a.brk.startT]), [['a', '10:00']]);
  eq(tx(l2), 'Breaks look complete');
  // a late meal that can just move: the line says so and the one tap adds no extra meal; + Add break offers an on-time one
  const l3 = [NE('07:00', '15:30', [['09:00', '09:15', 'rest'], ['12:30', '13:00', 'meal'], ['14:00', '14:15', 'rest']])];
  eq(tx(l3), 'Meal starts too late: start it by 12:00 PM');
  eq(C.missingBreakAdds(l3, CTX_F), []);
  eq(sug(l3), ['11:00', '11:30', 'meal']);
  // a meal keeps 30 minutes of work after it; on a later shift past the deadline, 1 hour in
  eq(sug([NE('08:00', '12:00', null, 'a'), NE('12:10', '16:10', null, 'b')], 'b', CTX_NY), ['15:10', '15:40', 'meal'], 'New York, Shift 2: not the last 30 minutes');
  eq(sug([NE('06:00', '12:00', null, 'a'), NE('12:15', '18:15', null, 'b')], 'b'), ['13:15', '13:45', 'meal'], 'deadline 11:00 AM passed before Shift 2');
  eq(sug([NE('07:00', '18:00', [['10:00', '10:30', 'meal'], ['14:00', '14:15', 'rest']])]), ['14:30', '15:00', 'meal'], 'a second meal 4 hours after the first');
  // two equal shifts: the second meal on the shift 4 hours after the first one ends
  const e2 = [NE('06:00', '12:00', null, 'a'), NE('12:15', '18:15', null, 'b')];
  eq(applyAdds(e2).filter(a => a.brk.kind === 'meal').map(a => [a.key, a.brk.startT]), [['a', '10:00'], ['b', '14:30']]);
  eq(tx(e2), 'Breaks look complete');
  // made-up shifts with room: a suggested meal never ends in the last 30 minutes
  for (let i = 0; i < 300; i++) {
    const day = bkDay(), en = day[bkRnd(day.length)];
    if (en.breaks.length) continue;
    const b = C.suggestBreak(day, en.key, CTX_F);
    const span = ((C.parseHhmm(en.outT) - C.parseHhmm(en.inT)) % 1440 + 1440) % 1440;
    if (b.kind === 'meal' && span >= 90) ok(((C.parseHhmm(en.outT) - C.parseHhmm(b.endT)) % 1440 + 1440) % 1440 >= 30, 'made-up day ' + i + ': ' + J([en.inT, en.outT, b]));
  }
});
check('tiny or full shifts: + Add break never overlaps a break or runs past the end (blank when there is no room); added breaks go in time order', () => {
  eq(sug([NE('07:00', '07:25', [['07:00', '07:10', 'rest']])]), ['07:11', '07:21', 'rest'], 'the next free minute, a minute clear of the rest');
  eq(sug([NE('07:00', '07:20', [['07:00', '07:10', 'rest']])]), ['07:11', '07:20', 'rest'], 'a minute clear, shorter to fit');
  eq(sug([NE('07:00', '07:11', [['07:00', '07:10', 'rest']])]), ['07:10', '07:11', 'rest'], 'no room for the minute: edge to edge rather than nothing');
  eq(sug([NE('07:00', '07:05')]), ['07:00', '07:05', 'rest'], 'cut to the shift');
  eq(sug([NE('07:00', '08:00', [['07:00', '07:30', 'rest'], ['07:30', '08:00', 'rest']])]), ['', '', 'rest'], 'no free minute: blank');
  const tiny = [NE('07:00', '07:25')];
  for (let k = 0; k < 6; k++) { const b = C.suggestBreak(tiny, tiny[0].key, CTX_F); if (!b.startT) break; tiny[0].breaks.push(b); }
  // a minute between breaks while there is room; a gap of a minute is not filled with a sliver of a break
  eq(tiny[0].breaks.map(b => [b.startT, b.endT]), [['07:00', '07:10'], ['07:11', '07:21'], ['07:22', '07:25']], 'pressed again and again: never stacked');
  eq(codes(C.validateAfter(C.entryAfter(tiny[0], '2026-10-06', C.TZ), { tz: C.TZ, date: '2026-10-06' })), []);
  const zero = [NE('07:00', '07:00', [['07:00', '07:10', 'rest']])];
  eq(sug(zero), ['', '', 'rest'], 'zero length: the 10-min rest once');
  // a break with only a start (still open) or only an end keeps 15 minutes beside that time clear
  const open = [NE('08:00', '16:25', [['09:55', '10:05', 'rest'], ['12:10', '', 'rest'], ['14:10', '14:20', 'rest']])];
  const om = applyAdds(open).map(a => a.brk).find(b => b.kind === 'meal');
  ok(om && (C.parseHhmm(om.endT) <= 12 * 60 + 10 || C.parseHhmm(om.startT) >= 12 * 60 + 25), 'meal clear of the open 12:10 break: ' + J(om));
  const half = [NE('08:00', '16:30', [['', '12:00', 'rest']])], hb = C.suggestBreak(half, half[0].key, CTX_F);
  ok(C.parseHhmm(hb.endT) <= 11 * 60 + 45 || C.parseHhmm(hb.startT) >= 12 * 60, 'clear of a break with only its 12:00 end: ' + J(hb));
  // time order (Save sorts them too)
  const o = NE('07:00', '15:30', [['10:50', '11:05', 'rest'], ['14:30', '15:00', 'meal']]);
  const nb = (s, e) => ({ startT: s, endT: e, kind: 'rest', orig: null });
  eq([C.breakIndexFor(o, nb('12:40', '12:55'), '2026-10-06', C.TZ), C.breakIndexFor(o, nb('07:30', '07:45'), '2026-10-06', C.TZ),
    C.breakIndexFor(o, nb('15:10', '15:20'), '2026-10-06', C.TZ), C.breakIndexFor(o, nb('', ''), '2026-10-06', C.TZ)], [1, 0, 2, 2]);
  const night = NE('22:00', '06:00', [['23:00', '23:15', 'rest']]);
  eq([C.breakIndexFor(night, nb('02:00', '02:15'), '2026-10-06', C.TZ), C.breakIndexFor(night, nb('22:30', '22:45'), '2026-10-06', C.TZ)], [1, 0], 'past midnight: 2:00 AM comes after 11:00 PM');
});
check('page: the Breaks line sits under the shifts and updates as times change; + Add break comes filled in; Add missing breaks adds them all', () => {
  const app = block('ts-app'), eb = appFn('editorBody');
  ok(/<div id="edBreaks" aria-live="polite">\$\{breakLineHtml\(raw, tz\)\}<\/div>/.test(eb), 'the line');
  ok(eb.indexOf('entryHtml(en, i, tz)') < eb.indexOf('id="edBreaks"') && eb.indexOf('id="edBreaks"') < eb.indexOf('data-act="ed-add-shift"'), 'under the shifts, above + Add a shift');
  const bl = appFn('breakLineHtml');
  ok(/C\.editorBreakStatus\(E\.entries, ctx\)/.test(bl) && /class="ed-bline \$\{st\.tone\}"/.test(bl) && /data-act="ed-add-missing">Add missing breaks</.test(bl) && /C\.missingBreakAdds\(E\.entries, ctx\)\.length > 0/.test(bl), 'status, tone, and the one-tap link only when it would add something');
  ok(/const region = raw\.region \|\| C\.regionOfCompany\(raw\.company\), z = tz \|\| C\.rowTz\(raw\)/.test(appFn('edCtx')) && /tz: z, company: raw\.company, region,/.test(appFn('edCtx')), "the row's own region and clock");
  ok(/setHTML\(\$\('edBreaks'\), breakLineHtml\(raw, tz\)\)/.test(appFn('onEditorInput')), 'live as times and types change');
  ok(/edInsertBreak\(raw, en, C\.suggestBreak\(E\.entries, k, edCtx\(raw\)\)\)/.test(appFn('edAddBreak')) && /edFocus\(k, 'bs', i\)/.test(appFn('edAddBreak')), '+ Add break is filled in, and the new break gets the focus');
  ok(/C\.breakIndexFor\(en, b, raw\.work_date, C\.rowTz\(raw\)\); en\.breaks\.splice\(i, 0, b\)/.test(appFn('edInsertBreak')) && /edInsertBreak\(raw, en, a\.brk\)/.test(appFn('edAddMissing')) && !/en\.breaks\.push/.test(appFn('edAddBreak') + appFn('edAddMissing')), 'added breaks go in among the others in time order');
  ok(/case 'ed-add-missing': edAddMissing\(\); break;/.test(app) && /C\.missingBreakAdds\(E\.entries, edCtx\(raw\)\)/.test(appFn('edAddMissing')) && /Check the times, then save\./.test(appFn('edAddMissing')), 'Add missing breaks, then a note to check them');
  ok(/\.ed-bline\.warn\{border-color:var\(--unpaid-line\)/.test(src) && /\.ed-bline\.ok\{border-color:var\(--paid-line\)/.test(src), 'amber while missing, green when complete');
});

// ---------------------------------------------------------------------------------------------
// 16. the rollout review of 2026-10-21 (Gianni: "roll out the edit feature to all the current managers"):
//     one check per fix. Synthetic rows only.
// ---------------------------------------------------------------------------------------------
check('review: a change being sent to Gusto (applying) stays Pending with its times, says "going to Gusto now", and cannot be changed or cancelled meanwhile', () => {
  const raw = edRow([ED_S1]), me = { email: 'm@wizardtrees.com', is_admin: false };
  const after = AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]);
  const sending = ED({ times_status: 'applying', times_claimed_at: '2026-10-07T19:00:05Z', after });   // claimed by the noon run
  eq([C.editStatus(sending), C.editShownStatus(sending, new Set()), C.partShow(sending, 'times', 0)], ['pending', 'pending', 'pending'], 'never Undone');
  const o = OV(raw, [sending]);
  eq([o.first_in, o.edit.pending.length, o.shifts[0].edited.times], [EP('07:30'), 1, 'pending'], 'the board keeps the change and its Pending pill');
  eq(C.editPartLines(sending, C.TZ, '2026-10-07T19:10:00Z'), ['Start and end: going to Gusto now']);
  eq(C.editPartLines(sending, C.TZ, '2026-10-07T19:40:00Z'), ['Start and end: late, not in Gusto yet'], 'a claim half an hour old: the run stopped half way');
  ok(C.editTip(sending, C.TZ, '2026-10-07T19:10:00Z').startsWith('Pending: changed here, not in Gusto yet.'), 'the bubble');
  eq(C.editorEntries(raw, o, [sending], me).map(e => e.readonly || ''), ['applying'], 'read-only in the editor');
  const del = ED({ id: 'd1', action: 'delete', after: null, breaks_status: 'applying' });
  eq(C.editorEntries(raw, OV(raw, [del]), [del], me).map(e => [e.del, e.readonly]), [[true, 'applying']], 'a delete being sent');
  ok(!C.cancelEdit([sending], 'x1', { email: 'boss@wizardtrees.com', is_admin: true }).ok, 'nobody cancels it then (ts_edit_cancel refuses)');
  ok(/being sent to Gusto right now/.test(C.submitEdit([sending], raw, { shift_id: 's1', action: 'update', after: AFTER('07:45', '15:30') }, { email: me.email, now: '2026-10-07T20:05:00Z', today: '2026-10-07', id: 'n' }).error), 'nor replaces it (ts_edit_submit refuses)');
  ok(/'applying'/.test(SQL_EDITS || "'applying'"), 'the server has the status');
  const app = block('ts-app');
  ok(/!C\.editSending\(e\)/.test(appFn('mayCancel')), 'no Cancel button while it is sent');
  ok(appFn('entryHtml').includes('Being sent to Gusto right now. It can be changed here once that is done.'), 'the editor says why');
  ok(/pending: e => has\(e, 'pending'\) \|\| has\(e, 'applying'\)/.test(appFn('editsAdminHtml')), 'Admin > Edits counts it as Pending');
  ok(/being sent to Gusto right now\/i\.test\(errText\(error\)\)/.test(appFn('runEditOp')), "the server's \"try again in a few minutes\" is not repeated");
});
check('review: Needs a look can be cleared by its maker or an admin once Gusto is checked and right (ts_edit_cancel allows it)', () => {
  const raw = edRow([ED_S1]);
  const att = ED({ id: 'c1', times_status: 'conflict', times_error: 'Clock-in moved in Gusto.', after: AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) });
  const cl = C.cancelEdit([att], 'c1', { email: 'm@wizardtrees.com', now: '2026-10-08T15:00:00Z' });
  ok(cl.ok, cl.error);
  eq([cl.edit.times_status, cl.edit.times_error, cl.edit.cancelled_by, C.editStatus(cl.edit)], ['cancelled', 'Clock-in moved in Gusto.', 'm@wizardtrees.com', 'cancelled'], 'cleared, the reason kept');
  ok(OV(raw, cl.edits) === raw, 'the Needs a look pill is gone');
  ok(C.cancelEdit([att], 'c1', { email: 'boss@wizardtrees.com', is_admin: true }).ok, 'an admin');
  ok(!C.cancelEdit([att], 'c1', { email: 'other@wizardtrees.com' }).ok, 'nobody else');
  const half = ED({ id: 'h1', times_status: 'applied', breaks_status: 'failed', after: AFTER('07:30', '15:30') });
  eq(['times_status', 'breaks_status'].map(k => C.cancelEdit([half], 'h1', { email: 'm@wizardtrees.com' }).edit[k]), ['applied', 'cancelled'], 'what is in Gusto stays In Gusto');
  ok(!C.cancelEdit(cl.edits, 'c1', { email: 'm@wizardtrees.com' }).ok, 'once');
  if (SQL_EDITS) ok(/in \('pending', 'conflict', 'failed'\) then 'cancelled'/.test(SQL_EDITS), 'ts_edit_cancel clears conflict and failed parts too');
  const app = block('ts-app');
  ok(/C\.CANCELLABLE\.includes\(e\.times_status\)/.test(appFn('mayCancel')) && /!e\.cancelled_at/.test(appFn('mayCancel')), 'Cancel or Clear: waiting, conflict or failed parts');
  const eh = appFn('editorHistory');
  ok(/st === 'pending' \|\| clear/.test(eh) && eh.includes("'Gusto is right: clear this'") && eh.includes("'Clear it'"), 'the editor offers Clear on a Needs a look');
  ok(/clear \? 'Clear' : 'Cancel'/.test(appFn('editAdminRow')) && /Cleared\. Gusto keeps what it has\./.test(appFn('adminCancelEdit')) && /Cleared\. Gusto keeps what it has\./.test(appFn('edCancelChange')), 'and Admin > Edits; the toast says so');
});
check('review: a day can be edited only while the next run can still take the change to Gusto; a last-period day says paid days are fixed in Gusto', () => {
  // the old previous period (Sep 26 to Oct 9) drops out when the period of Oct 24 starts
  ok(C.canEditForRun('2026-10-01', C.TZ, '2026-10-24T01:00:00Z'), 'Friday 6 PM Pacific: the 7 PM run is still Friday');
  ok(C.canEditForRun('2026-10-01', C.TZ, '2026-10-24T01:59:59Z'), 'a second before 7 PM Friday');
  ok(!C.canEditForRun('2026-10-01', C.TZ, '2026-10-24T02:00:00Z'), 'Friday 7 PM Pacific: that run has started; the next is Saturday 5 AM, a new period');
  ok(!C.canEditForRun('2026-10-01', C.TZ, '2026-10-24T02:30:00Z'), 'Friday 7:30 PM Pacific: the next run is Saturday 5 AM, a new period');
  ok(C.canEditForRun('2026-10-12', C.TZ, '2026-10-24T02:30:00Z'), 'a day of the current period stays');
  ok(C.canEditForRun('2026-10-01', 'America/New_York', '2026-10-24T01:30:00Z'), 'New York, 9:30 PM Friday: the 10 PM run is Friday');
  ok(!C.canEditForRun('2026-10-01', 'America/New_York', '2026-10-24T02:30:00Z'), 'New York after 10 PM Friday: the next run is 8 AM Saturday');
  // a Friday that ends no pay period (Oct 16, in the period of Oct 10 to 23): after the 7 PM run the previous period stays
  ok(C.canEditForRun('2026-09-28', C.TZ, '2026-10-17T02:30:00Z') && C.canEditForRun('2026-09-28', 'America/New_York', '2026-10-17T02:30:00Z'), 'Fri Oct 16, 7:30 PM Pacific: Sep 28 can still be changed');
  ok(C.canEditForRun('2026-09-26', C.TZ, '2026-10-17T06:59:59Z'), 'up to midnight that Friday');
  // the next period end, Fri Nov 6 (standard time by then): the same 7 PM cut-off, Pacific and New York
  ok(C.canEditForRun('2026-10-12', C.TZ, '2026-11-07T02:59:59Z') && !C.canEditForRun('2026-10-12', C.TZ, '2026-11-07T03:00:00Z'), 'Fri Nov 6: to 6:59:59 PM PST, not from 7 PM');
  ok(C.canEditForRun('2026-10-12', 'America/New_York', '2026-11-07T02:59:59Z') && !C.canEditForRun('2026-10-12', 'America/New_York', '2026-11-07T03:00:00Z'), 'New York: to 9:59:59 PM EST, not from 10 PM');
  ok(!C.canEditForRun('2026-09-20', C.TZ, '2026-10-21T18:00:00Z') && !C.canEditForRun('2026-10-22', C.TZ, '2026-10-21T18:00:00Z'), 'outside the window, a future day');
  eq([C.inLastPeriod('2026-10-05', '2026-10-21'), C.inLastPeriod('2026-10-12', '2026-10-21'), C.inLastPeriod('2026-10-09', '2026-10-09')], [true, false, false]);
  const app = block('ts-app');
  ok(/This pay period closes for changes before the next run \(/.test(appFn('noEditMsg')), 'the button is gone and the reason is said');
  ok(/\$\{periodHint\(raw, tz\)\}/.test(appFn('editorBody')) && /if \(!ps && C\.inLastPeriod\(raw\.work_date, rowToday\(raw\)\)\) return h`<p class="hint">This day is in the last pay period\. If its payroll has already run, Gusto will not take a change: fix it in Gusto instead\.<\/p>`/.test(appFn('periodHint')), 'the editor says it for a last-period day while nothing is known about its pay period');
  ok(/noEditMsg\(raw0\) \+ '\.'/.test(appFn('saveDayEdits')), 'Save refuses with the same words');
});
check('review: Save says nothing goes to Gusto when the server stored nothing waiting (a pending change put back to what Gusto has)', () => {
  const raw = edRow([ED_S1]), me = { email: 'm@wizardtrees.com', is_admin: false };
  const ctx = (id, at) => ({ email: me.email, now: at || '2026-10-07T18:00:00Z', today: '2026-10-07', id });
  const a = C.submitEdit([], raw, { shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]) }, ctx('p1'));
  const en = C.editorEntries(raw, OV(raw, a.edits), a.edits, me);
  en[0].inT = '07:00';                                   // back to what Gusto has
  const plan = C.editPlan(raw, en, {});
  eq(plan.ops.map(o => [o.type, o.action, o.expect]), [['submit', 'update', ['p1']]], 'still sent: it takes the waiting change back');
  const b = C.submitEdit(a.edits, raw, { shift_id: 's1', action: 'update', after: plan.ops[0].after, expect: plan.ops[0].expect }, ctx('p2', '2026-10-07T18:05:00Z'));
  ok(b.ok, b.error);
  eq([b.edit.times_status, b.edit.breaks_status], ['none', 'none']);
  eq(C.saveMessage([{ op: plan.ops[0], edit: b.edit }], 'at noon today'), 'Saved. The shift is back to what Gusto has, so nothing goes to Gusto.');
  eq(C.saveMessage([{ op: { type: 'submit' }, edit: a.edit }], 'at noon today'), 'Saved. It goes to Gusto at noon today and shows as Pending until then.');
  eq(C.saveMessage([{ op: { type: 'cancel' }, edit: null }], 'at noon today'), 'Saved.', 'a cancel alone');
  eq(C.saveMessage([{ op: { type: 'cancel' } }, { op: { type: 'submit' }, edit: { times_status: 'pending', breaks_status: 'none' } }], 'at 7 PM today'), 'Saved. It goes to Gusto at 7 PM today and shows as Pending until then.', 'an add changed: cancelled and added again');
});
check('review: an update or delete sends p_expect (the waiting changes the editor showed), so another manager\'s newer change is never replaced unseen', () => {
  const raw = edRow([ED_S1, ES('s2', '16:00', '18:00')]);
  const ctx = (id, email, at) => ({ email: email || 'm@wizardtrees.com', now: at || '2026-10-07T18:00:00Z', today: '2026-10-07', id });
  const up = after => ({ shift_id: 's1', action: 'update', after });
  const mine = C.submitEdit([], raw, Object.assign(up(AFTER('07:30', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']])), { expect: [] }), ctx('m1'));
  ok(mine.ok, mine.error);
  // a page opened before m1 was saved shows nothing waiting: refused
  const late = C.submitEdit(mine.edits, raw, Object.assign(up(AFTER('07:45', '15:30')), { expect: [] }), ctx('t1', 'other@wizardtrees.com', '2026-10-07T18:01:00Z'));
  ok(!late.ok && /Someone changed this shift since you opened it/.test(late.error), late.error);
  ok(C.submitEdit(mine.edits, raw, Object.assign(up(AFTER('07:45', '15:30')), { expect: ['m1'] }), ctx('t2', 'other@wizardtrees.com')).ok, 'shown: it may replace it');
  const gone = C.cancelEdit(mine.edits, 'm1', { email: 'm@wizardtrees.com', now: '2026-10-07T18:02:00Z' }).edits;
  ok(/Someone changed this shift/.test(C.submitEdit(gone, raw, Object.assign(up(AFTER('07:45', '15:30')), { expect: ['m1'] }), ctx('t3')).error || ''), 'one it showed was cancelled since');
  ok(C.submitEdit(mine.edits, raw, up(AFTER('07:45', '15:30')), ctx('t4')).ok, 'no expect: no check (as p_expect null)');
  const en = C.editorEntries(raw, OV(raw, mine.edits), mine.edits, { email: 'm@wizardtrees.com', is_admin: false });
  en[0].outT = '15:45'; en[1].del = true;
  eq(C.editPlan(raw, en, {}).ops.map(o => [o.action, o.expect]), [['update', ['m1']], ['delete', []]], 'the editor sends what it showed');
  if (SQL_EDITS) ok(/p_expect jsonb default null/.test(SQL_EDITS) && /Someone changed this shift since you opened it/.test(SQL_EDITS), 'ts_edit_submit takes p_expect');
});
check('review: managers are offered only the kinds of change the worker has sent with a person watching (adding, deleting and New York wait for a supervised run)', () => {
  const app = block('ts-app');
  ok(/const EDIT_PROVEN = \{ add: true, delete: true, ny: true,[^}]*midnight: true, nyMidnight: false, midnightEnd: false,[^}]*midnightDelete: false, nyMidnightDelete: false,[^}]*note: false, nyNote: false,[^}]*job: true, nyJob: false,[^}]*addJob: true, nyAddJob: false,[^}]*startAfterClockout: true, nyStartAfterClockout: false \};/.test(app), 'adding and deleting shifts and New York days proven 2026-10-22/23; the first-day end fix proven in CA 2026-10-30 (not New York), its 11:59 PM end and whole-shift deletes not yet (2026-11-16), nor notes in either region (2026-10-29), nor job changes or adds on a picked job (2026-10-30), and a start moved once the shift ended proven in CA 2026-11-09 (not yet in New York)');
  ok(/function mayEdit\(what\) \{ const a = actor\(\); return !!\(a && a\.is_admin\) \|\| C\.fullViewer\(a\) \|\| !!EDIT_PROVEN\[what\]; \}/.test(app), 'admins and full viewers keep them all');
  const fv = { is_admin: false, active: true, grants: [{ company: '*', department: '*' }] }, mgr = { is_admin: false, active: true, grants: [{ company: 'filifera', department: 'Trim' }] };
  ok(C.fullViewer(fv) && !C.fullViewer(mgr), 'a full viewer (every CA company) gets add and delete; a department manager does not');
  ok(/rowRegion\(r\) !== 'NY' \|\| mayEdit\('ny'\)/.test(app.match(/function canEditRow\(r\) \{[^\n]*\}/)[0]), 'no Edit on a New York day for a manager');
  ok(/New York days cannot be changed here yet: change this day in Gusto/.test(appFn('noEditMsg')), 'and why');
  ok(/\$\{mayEdit\('add'\) \? h`<div class="ed-more"><button type="button" class="btn sm" data-act="ed-add-shift"/.test(appFn('editorBody')), '+ Add a shift');
  const eh = appFn('entryHtml');
  ok(/const canDel = en\.kind !== 'shift' \|\| mayEdit\('delete'\);/.test(eh) && /\$\{canDel \? h`<button type="button" class="linkbtn danger" data-act="ed-del"/.test(eh), 'Delete this shift (a waiting add can still be taken back)');
});
check('review: the hint names the phone button, and a Pending pill reads Late once its run passed', () => {
  ok(/<b id="edHintHow">Edit<\/b>/.test(markup) && /phoneLike\(\) \? 'Edit times or breaks \(open a day\)' : 'Edit'/.test(appFn('renderEdHint')), 'on a phone: Edit times or breaks, inside a day');
  const late = demo.edits.filter(e => C.editLate(e, NOW));
  ok(late.length >= 1 && late.every(e => C.editStatus(e) === 'pending'), 'the demo has a late one');
  ok(/ed\.pending\.every\(e => C\.editLate\(e, now\)\) \? 'Late' : 'Pending'/.test(appFn('editPills')), 'the pill says Late when every waiting change on the day is late');
});

// ---------------------------------------------------------------------------------------------
// 16. nothing Gusto refuses for overlap (Gianni 2026-10-24: "can we make sure the app doesn't suggest break times that
//     would overlap and get denied by gusto?", after a change reached Gusto with a meal inside a rest that was never
//     ended). Synthetic rows only.
// ---------------------------------------------------------------------------------------------
check('overlap errors say what is in the way and sit on the break at fault; seconds show when only seconds are at fault', () => {
  const v = a => C.validateAfter(a, { tz: C.TZ, date: '2026-10-06' });
  eq(v(AFTER('07:00', '15:30', [['09:00', '09:30', 'meal'], ['09:20', '09:35', 'rest']])).map(e => [e.code, e.brk, e.msg]), [['brk_overlap', 1, "Overlaps the 9:00 AM meal. Breaks can't overlap."]]);
  // a rest Gusto ended at 10:17:20 shows as 10:17 here: a meal typed at 10:17 overlaps it by seconds, and the message says so
  const kept = { in: EP('07:00'), out: EP('15:30'), breaks: [{ start: '2026-10-06T10:04:10-07:00', end: '2026-10-06T10:17:20-07:00', kind: 'rest' }, { start: EP('10:17'), end: EP('10:47'), kind: 'meal' }] };
  eq(v(kept).map(e => [e.brk, e.msg]), [[1, "Overlaps the 10:04 AM rest (it ends at 10:17:20 AM). Breaks can't overlap."]]);
  kept.breaks[1] = { start: EP('10:18'), end: EP('10:48'), kind: 'meal' };
  eq(v(kept), [], 'a minute later is fine');
  // a start Gusto keeps to the second: a break in that same minute is outside the shift, and the message shows the seconds
  eq(v({ in: '2026-10-06T08:03:05-07:00', out: EP('15:30'), breaks: [{ start: EP('08:03'), end: EP('08:13'), kind: 'rest' }] }).map(e => e.msg), ['Breaks must be inside the shift (8:03:05 AM to 3:30 PM).']);
  eq(v(AFTER('07:00', '15:30', [['06:00', '06:10', 'rest']])).map(e => e.msg), ['Breaks must be inside the shift (7:00 AM to 3:30 PM).'], 'no seconds when they do not matter');
  eq(C.fmtTimeSec('2026-10-06T10:17:20-07:00', C.TZ), '10:17:20 AM'); eq(C.fmtTimeSec(EP('10:17'), C.TZ), '10:17 AM');
  // the page: a break's error under that break, a shift's under the shift, the cursor on the field at fault
  const sv = appFn('saveDayEdits'), eh = appFn('entryHtml'), bm = appFn('brkMsgHtml');
  ok(/en\.err = es\.filter\(x => x\.brk == null\)/.test(sv) && /if \(x\.brk != null\) en\.brkErr\[x\.brk\]/.test(sv), 'errors split by break');
  ok(/\$\{brkMsgHtml\(en, j, notes\[j\]\)\}\n\s+<\/div>`\)/.test(eh) && /<p class="ed-bmsg err" role="alert">\$\{e\}<\/p>/.test(bm), 'shown inside that break\'s row');
  ok(/en\.brkErr = null/.test(appFn('edInsertBreak')) && /en\.brkErr = null/.test(appFn('edRmBreak')), 'a break added or removed clears the old ones (the rows moved)');
  ok(/shift_overlap\|shift_overlap_day\|shift_swap\|split_shift\)\$\/\.test\(er\.code\) \? 'in'/.test(sv), 'an overlap puts the cursor on the start');
  ok(/\.ed-bmsg\{flex-basis:100%;grid-column:1\/-1;/.test(src), 'a full-width line in the row, also in the phone grid');
});
check('a changed shift may not run into another shift: the same day (one still clocked in runs on), or the day before or after around midnight', () => {
  const me = { email: 'm@wizardtrees.com', is_admin: true }, at = { today: '2026-10-21', now: Date.parse('2026-10-21T18:00:00Z') };
  const raw = edRow([ES('s1', '07:00', '11:00'), ES('s2', '13:00', null)]);   // s2: a clock-out forgotten on a past day
  const en = C.editorEntries(raw, raw, [], me, at);
  en.push(Object.assign(C.newEntry('n1'), { inT: '14:00', outT: '15:00' }));
  eq(C.editPlan(raw, en, {}).errors.n1.map(e => [e.code, e.msg]), [['shift_overlap', 'This shift overlaps the shift from 1:00 PM, still clocked in.']]);
  en[2].inT = '11:30'; en[2].outT = '12:30';
  eq(C.editPlan(raw, en, {}).errors, {}, 'before it is fine');
  en[2].inT = '10:30';
  eq(C.editPlan(raw, en, {}).errors.n1.map(e => e.msg), ['This shift overlaps the 7:00 AM to 11:00 AM shift.']);
  // the day before: a night shift to 6:00 AM, and this day's start moved earlier into it
  const day = edRow([ES('s1', '07:00', '15:30')]);
  const de = C.editorEntries(day, day, [], me, at);
  const prev = [{ in: '2026-10-05T22:00:00-07:00', out: EP('06:00'), date: '2026-10-05' }];
  de[0].inT = '05:00';
  eq(C.editPlan(day, de, { neighbors: prev }).errors[de[0].key].map(e => [e.code, e.msg]), [['shift_overlap_day', 'This shift overlaps the 10:00 PM to 6:00 AM shift on Mon, Oct 5.']]);
  eq(C.editPlan(day, de, {}).errors, {}, 'without the day before on the page, nothing to check');
  de[0].inT = '06:00';
  eq(C.editPlan(day, de, { neighbors: prev }).errors, {}, 'starting as it ends is fine');
  // the day after: this shift now runs past midnight into an early shift
  de[0].inT = '16:00'; de[0].outT = '02:00';
  const next = [{ in: '2026-10-07T01:00:00-07:00', out: '2026-10-07T09:00:00-07:00', date: '2026-10-07' }];
  eq(C.editPlan(day, de, { neighbors: next }).errors[de[0].key].map(e => e.code), ['shift_overlap_day']);
  // an untouched shift is never blamed, and a shift with its own error is fixed first (it does not blame others)
  eq(C.editPlan(day, C.editorEntries(day, day, [], me, at), { neighbors: [{ in: EP('06:00'), out: EP('08:00'), date: '2026-10-05' }] }).errors, {});
  // the page passes the person's shifts of the day before and after, as the board shows them (closed ones: an open
  // shift's end is not known)
  const nf = appFn('neighborShifts');
  ok(/C\.addDays\(raw\.work_date, -1\), C\.addDays\(raw\.work_date, 1\)/.test(nf) && /r\.company !== raw\.company \|\| r\.employee_uuid !== raw\.employee_uuid/.test(nf)
    && /boardRow\(r\)\.shifts/.test(nf) && /!s\.hours_only && s\.in && s\.out/.test(nf), 'the same person, the board\'s shifts, closed ones');
});
check('a rest over 30 minutes gets a warning under it (was it ever ended, or is it a meal?), never a block; typing keeps it current', () => {
  const lr = (s, e, k) => C.longRestText({ start: EP(s), end: EP(e), kind: k || 'rest' });
  eq([lr('10:04', '12:15'), lr('10:00', '10:45'), lr('10:00', '12:00'), lr('10:00', '10:30'), lr('12:00', '13:00', 'meal')],
    ['This rest runs 2 h 11 min: was it ever ended, or is it a meal?', 'This rest runs 45 min: was it ever ended, or is it a meal?', 'This rest runs 2 h: was it ever ended, or is it a meal?', '', '']);
  const raw = edRow([ES('s1', '08:03', '12:37', [EB('10:04', '12:15', 'rest')])]);
  const en = bkEntries(raw);
  eq(C.entryBreakNotes(en[0], raw.work_date, C.TZ), ['This rest runs 2 h 11 min: was it ever ended, or is it a meal?']);
  en[0].outT = '17:37';
  eq(C.editPlan(raw, en, {}).errors, {}, 'a warning, not an error: it still saves');
  en[0].breaks[0].endT = '10:17';
  eq(C.entryBreakNotes(en[0], raw.work_date, C.TZ), [''], 'gone once it is shortened');
  const bm = appFn('brkMsgHtml'), oi = appFn('onEditorInput');
  ok(/<p class="ed-bmsg warn" data-bw="\$\{en\.key \+ ':' \+ j\}"\$\{note \? '' : ' hidden'\}>/.test(bm), 'under its break, hidden when there is nothing to say');
  ok(/C\.entryBreakNotes\(en, raw\.work_date, tz\)\.forEach/.test(oi) && /el\.textContent = note; el\.hidden = !note;/.test(oi), 'updated as times are typed, without a re-render');
});
check('+ Add break and Add missing breaks keep clear of where Gusto still has a long rest, even once it is shortened here (the case of 2026-10-23)', () => {
  // Gusto: 8:03 AM to 12:37 PM with a rest from 10:04 AM that ran to 12:15 PM. The manager fixes the end (5:37 PM) and the rest (to 10:17 AM).
  const raw = edRow([ES('s1', '08:03', '12:37', [EB('10:04', '12:15', 'rest')])]);
  const fix = () => { const e = bkEntries(raw); e[0].outT = '17:37'; e[0].breaks[0].endT = '10:17'; return e; };
  eq(fix()[0].held, [[Date.parse(EP('10:04')) / 60000, Date.parse(EP('12:15')) / 60000]], 'held: where Gusto has the long rest (epoch minutes)');
  const day = fix(), adds = applyAdds(day, bkCtx(raw));
  // a minute clear of where the rest ends in Gusto (12:15), on a 5-minute mark: not edge to edge (review 2026-10-24)
  eq(adds.map(a => [a.brk.startT, a.brk.endT, a.brk.kind]), [['12:20', '12:50', 'meal'], ['15:05', '15:20', 'rest']], 'the meal after the rest as Gusto has it, not at noon');
  eq(C.editorBreakStatus(day, bkCtx(raw)).state, 'ok', 'and the day reads complete');
  eq(codes(C.validateAfter(C.entryAfter(day[0], raw.work_date, C.TZ), { tz: C.TZ, date: raw.work_date })), []);
  eq(sug(fix(), null, bkCtx(raw)), ['12:20', '12:50', 'meal'], '+ Add break the same way');
  // removed here: still clear of it
  const gone = bkEntries(raw); gone[0].outT = '17:37'; gone[0].breaks = [];
  const g = sug(gone, null, bkCtx(raw));
  ok(g[2] === 'meal' && (C.parseHhmm(g[1]) <= 10 * 60 + 4 || C.parseHhmm(g[0]) >= 12 * 60 + 15), J(g));
  // left as it is: busy like any break
  const left = bkEntries(raw); left[0].outT = '17:37';
  const l = sug(left, null, bkCtx(raw));
  ok(C.parseHhmm(l[1]) <= 10 * 60 + 4 || C.parseHhmm(l[0]) >= 12 * 60 + 15, J(l));
  // a long rest over the whole usual meal window: no spot clear of it there, so the meal goes where it always would (the
  // browser task then saves the change in a safe order: the rest first, the meal after)
  const wide = edRow([ES('s1', '08:00', '17:00', [EB('09:00', '13:30', 'rest')])]);
  const w = bkEntries(wide); w[0].breaks[0].endT = '09:15';
  const plain = bkEntries(edRow([ES('s1', '08:00', '17:00', [EB('09:00', '09:15', 'rest')])]));
  eq(sug(w, null, bkCtx(wide)), sug(plain, null, bkCtx(wide)), 'as with no long rest');
  // made-up days with a long rest from Gusto, shortened here: whatever is added is valid and never overlaps
  for (let i = 0; i < 200; i++) {
    const st = 360 + bkRnd(240), len = 300 + bkRnd(360), rs = st + 30 + bkRnd(120), rl = 31 + bkRnd(150);
    if (rs + rl > st + len) continue;
    const r = edRow([ES('s1', hm(st), hm(st + len), [EB(hm(rs), hm(rs + rl), 'rest')])]);
    const d = bkEntries(r); d[0].breaks[0].endT = hm(rs + 5 + bkRnd(10));
    applyAdds(d, bkCtx(r));
    eq(codes(C.validateAfter(C.entryAfter(d[0], r.work_date, C.TZ), { tz: C.TZ, date: r.work_date })), [], 'made-up day ' + i + ' ' + J([d[0].inT, d[0].outT, d[0].breaks.map(b => [b.startT, b.endT, b.kind])]));
  }
});

// review 2026-10-24 (editor): every break Gusto has now steers the suggestions, from Gusto's own shift; the page orders
// changes across shifts the way Gusto can take them; messages show the seconds at fault and sit on the break typed here.
const mins = t => Date.parse(EP(t)) / 60000;
const clearOf = (b, from, to) => C.parseHhmm(b[1]) < C.parseHhmm(from) || C.parseHhmm(b[0]) > C.parseHhmm(to);   // a minute or more clear
check('suggestions keep clear of every break Gusto has now: moved, removed, never ended, or changed by a change still waiting', () => {
  // (a) a rest moved away in the editor: its old place stays held until the change goes in
  const ra = edRow([ES('s1', '07:00', '15:30', [EB('11:00', '11:10', 'rest')])]);
  const a = bkEntries(ra);
  eq(a[0].held, [[mins('11:00'), mins('11:10')]], 'held: every break Gusto has, not only long rests');
  a[0].breaks[0].startT = '14:00'; a[0].breaks[0].endT = '14:10';
  const sa = sug(a, null, bkCtx(ra));
  ok(sa[2] === 'meal' && clearOf(sa, '11:00', '11:10'), 'moved: ' + J(sa));
  // (b) a rest removed in the editor: Add missing breaks keeps clear of where it was
  const rb = edRow([ES('s1', '07:00', '15:30', [EB('10:50', '11:20', 'rest')])]);
  const b = bkEntries(rb); b[0].breaks = [];
  const ab = applyAdds(b, bkCtx(rb));
  ok(ab.length && ab.every(x => clearOf([x.brk.startT, x.brk.endT], '10:50', '11:20')), 'removed: ' + J(ab.map(x => [x.brk.startT, x.brk.endT])));
  // (c) a rest Gusto never ended: it runs on in Gusto until the change goes in, so the meal goes before it when it can
  const rc = edRow([ES('s1', '08:03', '17:37', [EB('10:04', null, 'rest')])]);
  const cc = bkEntries(rc);
  eq(cc[0].held, [[mins('10:04'), Infinity]].map(x => x.map(v => v === Infinity ? null : v)), 'open: runs on (Infinity)');
  cc[0].breaks[0].endT = '10:15';
  const sc = sug(cc, null, bkCtx(rc));
  ok(sc[2] === 'meal' && C.parseHhmm(sc[1]) < C.parseHhmm('10:04'), 'never ended: ' + J(sc));
  eq(codes(C.validateAfter(C.entryAfter(Object.assign({}, cc[0], { breaks: cc[0].breaks.concat([{ startT: sc[0], endT: sc[1], kind: sc[2], orig: null }]) }), rc.work_date, C.TZ), { tz: C.TZ, date: rc.work_date })), []);
  // (d) a change still waiting shortened the long rest: the board shows 10:17, but Gusto has 10:04 to 12:15 until the run
  const rd = edRow([ES('s1', '08:03', '12:37', [EB('10:04', '12:15', 'rest')])]);
  const w = ED({ id: 'w1', shift_id: 's1', before: C.shiftSnap(rd.shifts[0]), after: { in: EP('08:03'), out: EP('17:37'), breaks: [{ start: EP('10:04'), end: EP('10:17'), kind: 'rest' }] },
    times_status: 'pending', breaks_status: 'pending', created_at: '2026-10-21T15:00:00Z' });
  const d = C.editorEntries(rd, OV(rd, [w], '2026-10-21'), [w], BK_ME, { today: '2026-10-21', now: BK_NOW });
  eq([d[0].breaks[0].endT, d[0].outT], ['10:17', '17:37'], 'the editor shows the waiting change');
  eq(d[0].held, [[mins('10:04'), mins('12:15')]], 'held from Gusto\'s shift, not the board\'s');
  const ad = applyAdds(d, bkCtx(rd));
  ok(ad.length && ad.every(x => clearOf([x.brk.startT, x.brk.endT], '10:04', '12:15')), 'waiting: ' + J(ad.map(x => [x.brk.startT, x.brk.endT])));
  // a shift Gusto does not have yet holds nothing
  eq(C.entryOf({ in: EP('07:00'), out: EP('15:00'), breaks: [EB('10:00', '10:10', 'rest')] }, C.TZ, null).held, []);
  // the page builds entries this way
  const ee = (src.match(/function editorEntries\([\s\S]*?\n  \}/) || [''])[0];
  ok(/entryOf\(b \|\| s, tz, s\)/.test(ee) && /entryOf\(s, tz, null\)/.test(ee), 'held from the raw Gusto shift; none for a waiting add');
});
check('Save orders changes across shifts the way Gusto can take them: one moving out of the way first; two trading times are refused', () => {
  const me = { email: 'm@wizardtrees.com', is_admin: true }, at = { today: '2026-10-21', now: Date.parse('2026-10-21T18:00:00Z') };
  const raw = edRow([ES('s1', '07:00', '11:00'), ES('s2', '11:30', '15:00')]);
  const en = C.editorEntries(raw, raw, [], me, at);
  en[0].outT = '12:00'; en[1].inT = '12:30'; en[1].outT = '16:00';
  const p = C.editPlan(raw, en, {});
  eq(p.errors, {});
  eq(p.ops.map(o => [o.shift_id, o.wait || null]), [['s2', null], ['s1', [en[1].key]]], 's2 leaves 11:30 first; s1 waits on it');
  // nothing in the way: the order the editor shows
  const e2 = C.editorEntries(raw, raw, [], me, at); e2[0].outT = '10:30'; e2[1].outT = '16:00';
  eq(C.editPlan(raw, e2, {}).ops.map(o => [o.shift_id, o.wait || null]), [['s1', null], ['s2', null]]);
  // a delete makes room for a shift moving into its time: the delete first
  const e3 = C.editorEntries(raw, raw, [], me, at); e3[0].del = true; e3[1].inT = '08:00';
  eq(C.editPlan(raw, e3, {}).ops.map(o => [o.action, o.shift_id]), [['delete', 's1'], ['update', 's2']]);
  // each into the other's time: no order works
  const sw = edRow([ES('s1', '07:00', '09:00'), ES('s2', '10:00', '12:00')]);
  const e4 = C.editorEntries(sw, sw, [], me, at);
  e4[0].inT = '10:00'; e4[0].outT = '12:00'; e4[1].inT = '07:00'; e4[1].outT = '09:00';
  const p4 = C.editPlan(sw, e4, {});
  eq(p4.ops, []);
  eq(p4.errors[e4[0].key].map(e => [e.code, e.msg]), [['shift_swap', "This shift moves into the time the 10:00 AM to 12:00 PM shift has in Gusto now, and that shift moves into this one's. Gusto takes one change at a time, so save one of them now and the other after the next run."]]);
  // the page: a change that waits on one that did not save does not go either
  const sv = appFn('saveDayEdits');
  ok(/if \(\(op\.wait \|\| \[\]\)\.some\(w => failed\.has\(w\)\)\) \{ failed\.add\(op\.key\);/.test(sv), 'skipped when what it waits on failed');
});
check('a shift Gusto split at midnight (2026-10-25): its first day\'s part takes a real end (both days at once), the 12:00 AM part is carried over, and "End it at 11:59 PM" asks for exactly that', () => {
  const me = { email: 'm@wizardtrees.com', is_admin: true }, at = { today: '2026-10-21', now: Date.parse('2026-10-21T18:00:00Z'), midnight: { fix: true, end: true } };
  const first = { id: 's9', in: '2026-10-06T17:50:00-07:00', out: '2026-10-06T23:59:59-07:00', span_min: 370, worked_min: 370, hours_only: false, breaks: [] };
  // the producer flagged it as a forgotten clock-out (midnight_split): the only kind the editor offers to fix
  const MF = k => ({ code: 'midnight_split', sev: 'warn', msg: C.MIDNIGHT_MSG[k] });
  const day = edRow([first], { flags: [MF('start')] });
  const nb = [{ id: 's9', in: '2026-10-07T00:00:00-07:00', out: '2026-10-07T08:06:00-07:00', date: '2026-10-07', breaks: [] }];
  const fresh = (n) => C.editorEntries(day, day, [], me, Object.assign({ neighbors: n || nb }, at));
  const de = fresh();
  eq([de[0].readonly || null, de[0].split.role, de[0].split.date, de[0].split.breaks, de[0].split.fix], [null, 'first', '2026-10-07', 0, true], 'the first day\'s part is editable and knows its other part');
  // a real end before midnight: one update of the shift, nothing refused
  de[0].outT = '22:30';
  const p = C.editPlan(day, de, {});
  eq(p.errors, {});
  eq(p.ops.map(o => [o.action, o.shift_id, o.after.in, o.after.out]), [['update', 's9', '2026-10-06T17:50:00-07:00', '2026-10-06T22:30:00-07:00']]);
  // the end left at 11:59 PM with another change: it asks for the real end
  const d2 = fresh(); d2[0].inT = '17:30';
  eq(C.editPlan(day, d2, {}).errors[d2[0].key].map(e => [e.code, e.msg]), [['split_end', 'Gusto ran this shift past midnight (it goes on as 12:00 AM to 8:06 AM on Wed, Oct 7, likely a missed clock-out). Give its real end time here: both days are fixed at once, and your other changes go with it.']]);
  // an end after midnight
  const d3 = fresh(); d3[0].outT = '01:00';
  eq(C.editPlan(day, d3, {}).errors[d3[0].key].map(e => [e.code, e.msg]), [['split_end', 'This shift ran past midnight in Gusto: end it before midnight on Tue, Oct 6 here (that fixes both days at once). To end it after midnight, change it in Gusto.']]);
  // breaks after midnight would be left outside it
  const d4 = fresh([Object.assign({}, nb[0], { breaks: [{ start: '2026-10-07T02:00:00-07:00', end: '2026-10-07T02:15:00-07:00' }] })]); d4[0].outT = '22:30';
  eq(C.editPlan(day, d4, {}).errors[d4[0].key].map(e => e.code), ['split_breaks']);
  // deleting it would take both days
  const d5 = fresh(); d5[0].del = true;
  eq(C.editPlan(day, d5, {}).errors[d5[0].key].map(e => e.msg), ['Gusto ran this shift past midnight under one id, so deleting it would also take 12:00 AM to 8:06 AM on Wed, Oct 7. To fix a missed clock-out, give it its real end time instead (both days are fixed at once); to remove the whole shift, delete it in Gusto.']);
  eq(C.editPlan(day, fresh(), {}).errors, {}, 'left alone: nothing to say');
  // another shift id after midnight, or a part that does not end at 11:59:59 PM: an ordinary shift
  eq(fresh([Object.assign({}, nb[0], { id: 's10' })])[0].split, undefined);
  eq(C.splitRole(Object.assign({}, first, { out: '2026-10-06T23:59:00-07:00' }), '2026-10-06', nb, C.TZ, 'tz'), null);
  // a person punching in Eastern time is split at ET midnight: read on the punch's own clock
  eq(C.splitRole({ id: 'f1', in: '2026-10-06T15:00:00-04:00', out: '2026-10-06T23:59:59-04:00' }, '2026-10-06',
    [{ id: 'f1', in: '2026-10-07T00:00:00-04:00', out: '2026-10-07T02:00:00-04:00', date: '2026-10-07' }], C.TZ, 'tz').role, 'first');
  // the 12:00 AM part: carried over, read-only here; "End it at 11:59 PM" is a delete of it with the worker's reason
  const carried = { id: 's9', in: '2026-10-07T00:00:00-07:00', out: '2026-10-07T08:06:00-07:00', span_min: 486, worked_min: 486, hours_only: false, breaks: [] };
  const cday = edRow([carried], { id: 'filifera:e1:2026-10-07', work_date: '2026-10-07', flags: [MF('cont')] });
  const prev = [{ id: 's9', in: first.in, out: first.out, date: '2026-10-06', breaks: [] }];
  const ce = C.editorEntries(cday, cday, [], me, Object.assign({ neighbors: prev }, at));
  eq([ce[0].readonly, ce[0].split.role, ce[0].split.date], ['carried', 'carried', '2026-10-06']);
  ce[0].outT = '01:00';
  eq(C.editPlan(cday, ce, {}), { ops: [], errors: {} }, 'nothing typed on it is sent');
  const ce2 = C.editorEntries(cday, cday, [], me, Object.assign({ neighbors: prev }, at)); ce2[0].endAtMidnight = true; ce2[0].del = true;
  eq(C.editPlan(cday, ce2, {}).ops.map(o => [o.type, o.action, o.shift_id, o.after, o.note]), [['submit', 'delete', 's9', null, 'End the shift at 11:59 PM']]);
  eq(C.entriesPreview(ce2, cday.work_date, C.TZ).worked, 0, 'the preview drops the part that goes');
  // the worker reads the same words (ts-edit-plan.mjs END_AT_MIDNIGHT_NOTE), checked on the Mac that has it
  const planFile = path.join(os.homedir(), 'gusto-sync', 'ts-edit-plan.mjs');
  if (fs.existsSync(planFile)) ok(fs.readFileSync(planFile, 'utf8').includes("export const END_AT_MIDNIGHT_NOTE = '" + C.END_AT_MIDNIGHT_NOTE + "';"), 'the worker\'s reason is the page\'s');
  // the page: Gusto's own shifts around the day (still clocked in ones and breaks included), the days read when the editor
  // opened; Save sends the op's own reason first; the carried part's buttons
  const nf = appFn('neighborShifts'), nd = appFn('neighborDays'), oe = appFn('openEditor'), rn = appFn('rawNeighbors');
  ok(/id: s\.id != null \? String\(s\.id\) : null/.test(nf) && /E\.nbRows/.test(nf), 'neighbors carry the shift id, and the days read when the editor opened');
  ok(/for \(const s of r\.shifts \|\| \[\]\) if \(s && !s\.hours_only && s\.in\) out\.push\(\{ id: s\.id != null \? String\(s\.id\) : null, in: s\.in, out: s\.out \|\| null, date: d, breaks: s\.breaks \|\| \[\] \}\)/.test(rn) && /E\.nbRows/.test(rn),
    'the split check reads Gusto\'s own shifts around the day');
  ok(/!\(S\.fetched \|\| \[\]\)\.some\(f => f\.from <= d && d <= f\.to\)/.test(nd) && /\.eq\('company', raw\.company\)\.eq\('employee_uuid', raw\.employee_uuid\)\.in\('work_date', want\)/.test(nd)
    && /catch \(e\) \{ console\.warn\('days around this one not read', e\); return none; \}/.test(nd) && /const none = Object\.assign\(\[\], \{ days: \[\] \}\);/.test(nd)
    && /const want = chainDates\(raw\)\.filter\(d => !\(S\.fetched/.test(nd), 'only days not loaded; a failed read is no neighbors (2026-12-04: and no days known)');
  ok(/E\.nbRows = nb;/.test(oe), 'kept for Save');
  ok(/runEditOp\(raw, op, op\.note \? C\.cutUnits\(op\.note \+ \(note \? ': ' \+ note : ''\), C\.EDIT_RULES\.noteMax\) : note\)/.test(appFn('saveDayEdits')), 'the op\'s own reason goes first');
  ok(/case 'ed-end-midnight': edEndMidnight\(d\.ek, true\); break;/.test(src) && /case 'ed-end-midnight-undo': edEndMidnight\(d\.ek, false\); break;/.test(src)
    && /case 'ed-open-day': edOpenDay\(d\.k\); break;/.test(src), 'the carried part\'s buttons are wired');
  ok(/if \(en\.readonly === 'carried'\) return carriedHtml\(en, label, pend, times\);/.test(appFn('entryHtml')) && /const canEnd = !!en\.split\.end && /.test(appFn('carriedHtml')), 'carried over parts say where to fix them; ending at 11:59 PM only where the core allowed it');
  ok(/en\.endAtMidnight/.test(appFn('editorDirty')), 'choosing 11:59 PM counts as a change on Cancel');
});
check('review 2026-10-25: a split shift is offered for a fix only when it is a forgotten clock-out in one pay period, to a sign-in the worker will serve', () => {
  const me = { email: 'm@wizardtrees.com', is_admin: false }, base = { today: '2026-10-21', now: Date.parse('2026-10-21T18:00:00Z') };
  const MF = k => ({ code: 'midnight_split', sev: 'warn', msg: C.MIDNIGHT_MSG[k] });
  const first = { id: 's9', in: '2026-10-06T17:50:00-07:00', out: '2026-10-06T23:59:59-07:00', span_min: 370, worked_min: 370, hours_only: false, breaks: [] };
  const nb = [{ id: 's9', in: '2026-10-07T00:00:00-07:00', out: '2026-10-07T08:06:00-07:00', date: '2026-10-07', breaks: [] }];
  const ent = (row, n, mid) => C.editorEntries(row, row, [], me, Object.assign({ neighbors: n || nb, midnight: mid }, base));
  // (F10) a forgotten clock-out, but the worker still holds 'midnight-split': a manager is told to fix it in Gusto, as before
  const flagged = edRow([first], { flags: [MF('start')] });
  const held = ent(flagged, null, { fix: false, end: false });
  eq([held[0].readonly, held[0].split.fix], ['split', false]);
  eq(C.splitWhy(held[0], C.TZ), 'Gusto ran this shift past midnight: it goes on as 12:00 AM to 8:06 AM on Wed, Oct 7 (likely a missed clock-out). Fix its end time in Gusto.');
  held[0].outT = '22:30';
  eq(C.editPlan(flagged, held, {}).ops, [], 'nothing typed on a read-only part is sent');
  delete held[0].readonly;   // ... and Save refuses it even if it got past the read-only view
  eq(C.editPlan(flagged, held, {}).errors[held[0].key].map(e => e.code), ['split_shift']);
  // (F12) real overnight work (no midnight_split flag): never offered as a missed clock-out, whoever is signed in
  const night = edRow([Object.assign({}, first, { in: '2026-10-06T20:54:00-07:00' })]);
  const nn = ent(night, [Object.assign({}, nb[0], { out: '2026-10-07T00:26:17-07:00' })], { fix: true, end: true });
  eq([nn[0].readonly, nn[0].split.forgotten, nn[0].split.fix], ['split', false, false]);
  eq(C.splitWhy(nn[0], C.TZ), 'This shift ran past midnight: Gusto keeps it on two days under one id (it goes on as 12:00 AM to 12:26 AM on Wed, Oct 7). Change it in Gusto.');
  ok(!/missed clock-out/.test(C.splitWhy(nn[0], C.TZ)), 'no "missed clock-out" for real overnight work');
  const nc = C.editorEntries(edRow([Object.assign({}, nb[0], { span_min: 26, worked_min: 26 })], { id: 'filifera:e1:2026-10-07', work_date: '2026-10-07' }), null, [], me,
    Object.assign({ neighbors: [{ id: 's9', in: first.in, out: first.out, date: '2026-10-06', breaks: [] }], midnight: { fix: true, end: true } }, base));
  eq([nc[0].readonly, nc[0].split.end], ['carried', false], 'its 12:00 AM part gets no "End it at 11:59 PM"');
  nc[0].endAtMidnight = true; nc[0].del = true;
  eq(C.editPlan(edRow([nb[0]], { id: 'filifera:e1:2026-10-07', work_date: '2026-10-07' }), nc, {}).ops, [], 'and Save sends nothing for it');
  // the two parts in different pay periods (Fri Oct 9 into Sat Oct 10): the browser task cannot see both
  const fri = edRow([Object.assign({}, first, { in: '2026-10-09T17:50:00-07:00', out: '2026-10-09T23:59:59-07:00' })], { id: 'filifera:e1:2026-10-09', work_date: '2026-10-09', flags: [MF('start')] });
  const fe = ent(fri, [{ id: 's9', in: '2026-10-10T00:00:00-07:00', out: '2026-10-10T08:06:00-07:00', date: '2026-10-10', breaks: [] }], { fix: true, end: true });
  eq([fe[0].readonly, fe[0].split.samePeriod, fe[0].split.fix], ['split', false, false]);
  ok(/is in another pay period\. Fix its end time in Gusto\.$/.test(C.splitWhy(fe[0], C.TZ)), C.splitWhy(fe[0], C.TZ));
  // (F12) a chain over three days: the middle part, and a first part whose next part runs past another midnight
  const mid = { id: 's9', in: '2026-10-07T00:00:00-07:00', out: '2026-10-07T23:59:59-07:00', date: '2026-10-07', breaks: [] };
  eq(C.splitRole(Object.assign({}, mid), '2026-10-07', [{ id: 's9', in: first.in, out: first.out, date: '2026-10-06' }, { id: 's9', in: '2026-10-08T00:00:00-07:00', out: '2026-10-08T03:00:00-07:00', date: '2026-10-08' }], C.TZ, 'tz').role, 'long');
  eq(C.splitRole(first, '2026-10-06', [mid], C.TZ, 'tz').role, 'long');
  eq(C.splitRole({ id: 's9', in: '2026-10-08T00:00:00-07:00', out: '2026-10-08T03:00:00-07:00' }, '2026-10-08', [Object.assign({}, mid, { date: '2026-10-07' })], C.TZ, 'tz').role, 'long');
  const le = ent(flagged, [mid], { fix: true, end: true });
  eq([le[0].readonly, le[0].split.fix], ['split', false]);
  eq(C.splitWhy(le[0], C.TZ), 'Gusto keeps this shift on more than two days under one id (it ran past midnight more than once). Change it in Gusto.');
  // the page: the switches, what each sign-in may send, and the carried part's words (no "fix it on the day before" when that
  // day is not offered for a fix)
  const app = block('ts-app');
  ok(/midnight: \{ fix: mayMidnight\(raw\), end: mayEdit\('midnightEnd'\), whole: mayWhole\(raw\), cross: mayCross\(raw\), chain: mayChain\(raw\), chainCross: mayChainCross\(raw\) \}/.test(appFn('openEditor'))
    && /chain: chainNeighbors\(raw\), chainKnown: dayKnown,/.test(appFn('openEditor')), 'the editor knows what this sign-in may send (2026-12-04: and a run-on shift\'s days)');
  const ch = appFn('carriedHtml');
  ok(/prevRow = prevKey \? S\.rows\.get\(prevKey\) \|\| null : null;/.test(ch) && /const canOpen = en\.split\.forgotten && !!prevRow && \(en\.split\.samePeriod \|\| mayCross\(prevRow\)\) && mayMidnight\(prevRow\) && canEditRow\(prevRow\);/.test(ch), 'Open <day before> only where that day can take the fix (in another pay period: only for a sign-in mayCross lets fix it, 2026-11-21; the day before checked first, review 2026-11-21)');
  const ct = appFn('carriedText');
  ok(/Fix its end on ' \+ prevDay \+ ': a new end there fixes both days at once\./.test(ct) && /Fix its end time in Gusto/.test(ct) && /Change it in Gusto\./.test(ct), 'each case says where to fix it');
  ok(/if \(en\.readonly === 'split'\) return h`[^\n]*C\.splitWhy\(en, tz\)/.test(appFn('entryHtml')), 'read-only parts say why');
  ok(/en\.split && en\.split\.fix \? h`<p class="pd-fine ed-split">/.test(appFn('entryHtml')), 'the "set its real end here" note only where it can be done');
  ok(/if \(!en \|\| en\.readonly !== 'carried' \|\| !en\.split \|\| !en\.split\.end\) return;/.test(appFn('edEndMidnight')), 'the button cannot be forced');
  ok(/midnight: true, nyMidnight: false, midnightEnd: false,[^}]*\};/.test(app), 'the first-day fix proven in California only (2026-10-30), the 11:59 PM end nowhere yet');
});
check('messages show the seconds that cause them, and an overlap is marked on the break typed here, not the one Gusto has', () => {
  const me = { email: 'm@wizardtrees.com', is_admin: true }, at = { today: '2026-10-21', now: Date.parse('2026-10-21T18:00:00Z') };
  // the day before ends at 6:00:30 AM; a start typed at 6:00 AM
  const day = edRow([ES('s1', '07:00', '15:30')]);
  const de = C.editorEntries(day, day, [], me, at); de[0].inT = '06:00';
  eq(C.editPlan(day, de, { neighbors: [{ id: 'p1', in: '2026-10-05T22:00:00-07:00', out: '2026-10-06T06:00:30-07:00', date: '2026-10-05' }] }).errors[de[0].key].map(e => e.msg),
    ['This shift overlaps the 10:00 PM to 6:00:30 AM shift on Mon, Oct 5.']);
  de[0].inT = '05:00';
  eq(C.editPlan(day, de, { neighbors: [{ id: 'p1', in: '2026-10-05T22:00:00-07:00', out: '2026-10-06T06:00:30-07:00', date: '2026-10-05' }] }).errors[de[0].key].map(e => e.msg),
    ['This shift overlaps the 10:00 PM to 6:00 AM shift on Mon, Oct 5.'], 'by an hour: no seconds');
  // the same day: a shift ending at 11:00:40 AM and a new one typed from 11:00 AM
  const two = edRow([Object.assign(ES('s1', '07:00', '11:00'), { out: '2026-10-06T11:00:40-07:00' })]);
  const te = C.editorEntries(two, two, [], me, at); te.push(Object.assign(C.newEntry('n1'), { inT: '11:00', outT: '13:00' }));
  eq(C.editPlan(two, te, {}).errors.n1.map(e => e.msg), ['This shift overlaps the 7:00 AM to 11:00:40 AM shift.']);
  // a kept rest Gusto ended at 3:20:30 PM, the end typed as 3:20 PM
  const v = a => C.validateAfter(a, { tz: C.TZ, date: '2026-10-06' });
  eq(v({ in: EP('07:00'), out: EP('15:20'), breaks: [{ start: EP('15:10'), end: '2026-10-06T15:20:30-07:00', kind: 'rest' }] }).map(e => e.msg),
    ['Breaks must be inside the shift (7:00 AM to 3:20 PM). This break ends at 3:20:30 PM.']);
  // a meal typed at 9:47 to 10:17 before a rest Gusto keeps from 10:16:40: the meal is marked, not the rest
  const kept = { in: EP('07:00'), out: EP('15:30'), breaks: [{ start: EP('09:47'), end: EP('10:17'), kind: 'meal' }, { start: '2026-10-06T10:16:40-07:00', end: EP('10:30'), kind: 'rest' }] };
  eq(C.validateAfter(kept, { tz: C.TZ, date: '2026-10-06', kept: [false, true] }).map(e => [e.brk, e.msg]), [[0, "Overlaps the 10:16 AM rest (it starts at 10:16:40 AM). Breaks can't overlap."]]);
  eq(v(kept).map(e => e.brk), [1], 'without kept: the later one, as before');
  // through the editor: the kept rest is the one Gusto has, left alone
  const r = edRow([ES('s1', '07:00', '15:30', [EB('10:16', '10:30', 'rest', { start: '2026-10-06T10:16:40-07:00' })])]);
  const en = C.editorEntries(r, r, [], me, at);
  en[0].breaks.unshift({ startT: '09:47', endT: '10:17', kind: 'meal', orig: null });
  eq(C.editPlan(r, en, {}).errors[en[0].key].map(e => [e.code, e.brk]), [['brk_overlap', 0]]);
});

// ---------------------------------------------------------------------------------------------
// 17. data errors (the producer's tiny_shift, long_rest, shift_overlap and midnight_split of 2026-10-24,
//     ~/gusto-sync/ca-ts-core.mjs dataFlags and its midnight pass): the page computes the same flags in the
//     same words, for the demo and for a day changed here. Made-up days only. Where the producer is on this
//     machine both run on the same days and must agree; elsewhere the expected answers below (taken from the
//     producer's own tests) stand in for it.
// ---------------------------------------------------------------------------------------------
const PRODUCER_FILE = path.join(os.homedir(), 'gusto-sync', 'ca-ts-core.mjs');
let P = null;
try { if (fs.existsSync(PRODUCER_FILE)) P = await import(pathToFileURL(PRODUCER_FILE).href); }
catch (e) { console.log('          (the producer did not load: ' + String((e && e.message) || e).split('\n')[0] + ')'); }
if (!P) console.log('          (no ~/gusto-sync/ca-ts-core.mjs here: data-error flags checked against the expected answers only)');
const DATA_CODES = ['tiny_shift', 'midnight_split', 'long_rest', 'long_meal', 'shift_overlap'];
const ALL_COS = ['filifera', 'slane', 'wafgus', 'imperial', 'wtny'];
const cOpts = co => ({ tz: C.rowTz({ company: co }), clock: C.rowClock({ company: co }) });
const pOpts = co => ({ tz: P.settingsFor(co).tz, clock: P.settingsFor(co).clock });
const zOff = co => co === 'wtny' ? '-04:00' : '-07:00';                       // October: EDT / PDT
const XT = (date, t, off) => date + 'T' + (t.length === 5 ? t + ':00' : t) + off;
const pad2 = n => String(n).padStart(2, '0');
const hmsOf = sec => pad2(Math.floor(sec / 3600)) + ':' + pad2(Math.floor(sec / 60) % 60) + ':' + pad2(sec % 60);
let dsSeq = 0;
// a stored ts_days shift on 2026-10-06 (wall times on the company's offset, or o.off); breaks [start, end|null, kind, {open}]
function DS(co, a, b, o) {
  const opt = o || {}, off = opt.off || zOff(co), date = opt.date || '2026-10-06';
  const t = v => v == null ? null : XT(date, v, off);
  const gm = v => Math.floor(Date.parse(v) / 60000);
  const breaks = (opt.breaks || []).map(([s, e, kind, x]) => ({ start: t(s), end: t(e), min: e ? Math.max(0, gm(t(e)) - gm(t(s))) : 0, kind, paid: kind === 'rest', src: 'gusto', open: !e || !!(x && x.open) }));
  return { id: opt.id || 'ds' + (++dsSeq), in: t(a), out: t(b), span_min: 0, worked_min: opt.hoursOnly || 0, hours_only: !!opt.hoursOnly, breaks };
}
const DHO = (co, min) => DS(co, '00:00:00', '23:59:59', { hoursOnly: min || 480 });
const ALONE1 = "The day's only shift lasted 1 min or less: was a clock-in missed? Fix the times in Gusto.";
const RETAP1 = 'Clocked in and out within 1 min: likely a mis-tap. Delete it or fix the times.';
const OVERLAP = 'Two shifts overlap: fix the times in Gusto.', TWICE = 'Same shift entered twice: delete one in Gusto.';
const LONG8 = [['10:00', '10:10', 'rest'], ['12:00', '12:30', 'meal']];
const sameId = DS('filifera', '08:00', '12:00');
const DF_CASES = [
  // tiny_shift
  ['the 4:44 PM - 4:44 PM day', 'filifera', [DS('filifera', '16:44:39', '16:44:50')], [['tiny_shift', ALONE1]]],
  ['zero length', 'filifera', [DS('filifera', '09:00:00', '09:00:00')], [['tiny_shift', ALONE1]]],
  ['a second under 5 minutes', 'filifera', [DS('filifera', '09:00:00', '09:04:59')], [['tiny_shift', "The day's only shift lasted 5 min or less: was a clock-in missed? Fix the times in Gusto."]]],
  ['exactly 5 minutes is a (short) shift', 'filifera', [DS('filifera', '09:00:00', '09:05:00')], []],
  ['two taps and nothing else', 'filifera', [DS('filifera', '16:44:39', '16:44:50'), DS('filifera', '16:45:02', '16:45:09')],
    [['tiny_shift', "The day's only 2 shifts each lasted 1 min or less: was a clock-in missed? Fix the times in Gusto."]]],
  ['a tap beside a running shift', 'filifera', [DS('filifera', '07:00:00', '07:00:20'), DS('filifera', '07:00:30', null)], [['tiny_shift', RETAP1]]],
  ['a tap beside an hours-entered shift', 'filifera', [DHO('filifera'), DS('filifera', '16:44:39', '16:44:50')], [['tiny_shift', RETAP1]]],
  ['two re-taps after a real shift', 'filifera', [DS('filifera', '08:01:07', '17:08:04', { breaks: LONG8 }), DS('filifera', '17:08:07', '17:08:23'), DS('filifera', '17:08:32', '17:08:36')],
    [['tiny_shift', '2 shifts clocked in and out within 1 min: likely mis-taps. Delete them or fix the times.']]],
  ['a shift still running has no length yet', 'filifera', [DS('filifera', '12:00', null)], []],
  ['a 12:00 AM piece is never a tap', 'filifera', [DS('filifera', '00:00:00', '00:02:18')], []],
  ['nor one Gusto closed at 11:59:59 PM', 'filifera', [DS('filifera', '23:58:30', '23:59:59')], []],
  ['nor an hours-entered shift, whatever its hours', 'filifera', [DHO('filifera', 3)], []],
  ['New York too', 'wtny', [DS('wtny', '16:44:39', '16:44:50')], [['tiny_shift', ALONE1]]],
  ['Waf & Gus punching in Eastern: the ET midnight piece is exempt on the Los Angeles clock', 'wafgus', [DS('wafgus', '00:00:00', '00:02:10', { off: '-04:00' })], []],
  ['... and the 11:59:59 PM ET cut', 'wafgus', [DS('wafgus', '23:57:00', '23:59:59', { off: '-04:00' })], []],
  ['... a Pacific tap at 9 PM is still one', 'wafgus', [DS('wafgus', '21:00:00', '21:02:10')], [['tiny_shift', "The day's only shift lasted 3 min or less: was a clock-in missed? Fix the times in Gusto."]]],
  ['New York: a Pacific punch cut at Pacific midnight is a midnight piece', 'wtny', [DS('wtny', '23:57:00', '23:59:59', { off: '-07:00' })], []],
  // long_rest
  ['a Gusto Rest of 2 h 8 min (New York)', 'wtny', [DS('wtny', '08:01:19', '16:55:31', { breaks: [['10:06', '12:14', 'rest']] })], [['long_rest', 'Rest of 2 h 8 min: was it ever ended?']]],
  ['a rest of 30 minutes is fine', 'filifera', [DS('filifera', '08:00', '16:30', { breaks: [['10:00', '10:30', 'rest'], ['12:00', '12:30', 'meal']] })], []],
  ['31 minutes', 'filifera', [DS('filifera', '08:00', '16:30', { breaks: [['10:00', '10:31', 'rest'], ['12:00', '12:30', 'meal']] })], [['long_rest', 'Rest of 31 min: was it ever ended?']]],
  ['an hour reads plainly', 'filifera', [DS('filifera', '08:00', '16:30', { breaks: [['10:00', '11:00', 'rest']] })], [['long_rest', 'Rest of 1 h: was it ever ended?']]],
  // long_meal (2026-11-09): an unpaid meal over 90 minutes, the producer's words
  ['a 3 h 53 min lunch (New York)', 'wtny', [DS('wtny', '07:53', '15:56', { breaks: [['12:02', '15:55', 'meal']] })], [['long_meal', 'Unpaid meal of 3 h 53 min: was the clock-in after it missed?']]],
  ['an hour and a half is fine', 'filifera', [DS('filifera', '08:00', '16:30', { breaks: [['12:00', '13:30', 'meal']] })], []],
  ['the longest one is named', 'filifera', [DS('filifera', '08:00', '16:30', { breaks: [['09:00', '09:40', 'rest'], ['13:00', '14:15', 'rest']] })], [['long_rest', 'Rest of 1 h 15 min: was it ever ended?']]],
  ['a long meal is no rest', 'filifera', [DS('filifera', '08:00', '16:30', { breaks: [['12:00', '12:40', 'meal']] })], []],
  ['a rest that ran to the clock-out is the open break\'s', 'filifera', [DS('filifera', '08:00', '12:06:44', { breaks: [['10:05', '12:06', 'rest', { open: true }]] })], []],
  ['a break with no end is 0 min', 'filifera', [DS('filifera', '08:00', '12:00', { breaks: [['10:00', null, 'rest']] })], []],
  // shift_overlap
  ['two shifts on the clock at once', 'filifera', [DS('filifera', '08:00', '12:00'), DS('filifera', '11:30', '16:00')], [['shift_overlap', OVERLAP]]],
  ['the same shift twice, to the minute', 'filifera', [DS('filifera', '08:00:12', '16:30:40'), DS('filifera', '08:00:00', '16:30:00')], [['shift_overlap', TWICE]]],
  ['back to back 3 seconds apart', 'filifera', [DS('filifera', '08:00', '12:06:29'), DS('filifera', '12:06:32', '13:00')], []],
  ['45 seconds of overlap', 'filifera', [DS('filifera', '08:00', '12:01:00'), DS('filifera', '12:00:15', '13:00')], []],
  ['a full minute', 'filifera', [DS('filifera', '08:00', '12:01:00'), DS('filifera', '12:00:00', '13:00')], [['shift_overlap', OVERLAP]]],
  ['a running shift covers what comes after it', 'filifera', [DS('filifera', '08:00', null), DS('filifera', '12:00', '13:00')], [['shift_overlap', OVERLAP]]],
  ['... and a shift that ends after it started', 'filifera', [DS('filifera', '08:00', null), DS('filifera', '06:00', '09:00')], [['shift_overlap', OVERLAP]]],
  ['... not one that ended before', 'filifera', [DS('filifera', '06:00', '07:00'), DS('filifera', '08:00', null)], []],
  ['one record listed twice is not two shifts', 'filifera', [sameId, Object.assign({}, sameId)], []],
  ['an hours-entered shift never overlaps a punch', 'filifera', [DHO('filifera', 240), DS('filifera', '13:00', '16:00')], []],
  ['New York too', 'wtny', [DS('wtny', '08:00', '10:00'), DS('wtny', '09:30', '11:00')], [['shift_overlap', OVERLAP]]],
  // together, in the producer's order
  ['a tap and an overlap', 'filifera', [DS('filifera', '08:00', '09:00'), DS('filifera', '08:30', '09:30'), DS('filifera', '13:00:05', '13:00:40')], [['tiny_shift', RETAP1], ['shift_overlap', OVERLAP]]],
  ['a long rest, a tap and an overlap', 'filifera', [DS('filifera', '08:00', '12:00', { breaks: [['09:00', '09:45', 'rest']] }), DS('filifera', '11:00', '15:00'), DS('filifera', '15:10:00', '15:10:30')],
    [['long_rest', 'Rest of 45 min: was it ever ended?'], ['tiny_shift', RETAP1], ['shift_overlap', OVERLAP]]],
];
check('data errors: each company reads punch times on the producer\'s clock (California converted to Los Angeles, New York on the punch\'s own)', () => {
  for (const co of ALL_COS) eq(cOpts(co), co === 'wtny' ? { tz: 'America/New_York', clock: 'punch' } : { tz: 'America/Los_Angeles', clock: 'tz' }, co);
  if (P) for (const co of ALL_COS) eq(cOpts(co), pOpts(co), co + ' (the producer)');
  eq(C.punchParts('2026-10-06T23:59:59-07:00', 'America/New_York'), { date: '2026-10-06', h: 23, m: 59, s: 59 }, 'as written');
  eq(C.clockParts('2026-10-06T23:59:59-07:00', 'America/New_York', 'tz'), C.zParts('2026-10-07T02:59:59-04:00', 'America/New_York'), 'converted');
  eq(C.punchParts('2026-10-07T06:59:59Z', C.TZ), C.zParts('2026-10-07T06:59:59Z', C.TZ), 'no numeric offset: read in the zone');
});
check('data errors: the page\'s dataFlags gives the producer\'s tiny_shift, long_rest and shift_overlap, in its words, on made-up days', () => {
  for (const [what, co, shifts, want] of DF_CASES) {
    const got = C.dataFlags(shifts, cOpts(co));
    eq(got.map(f => [f.code, f.msg]), want, what);
    ok(got.every(f => f.sev === 'warn'), what + ': warnings');
    if (P) eq(got, P.dataFlags(shifts, pOpts(co)), what + ' (the producer)');
  }
  eq(C.dataFlags([]), []); eq(C.dataFlags(null), []);
  for (const f of DF_CASES.flatMap(c => c[3]).concat(Object.entries(C.MIDNIGHT_MSG))) ok(!/[\u2013\u2014]/.test(f[1]) && f[1].length < 110, 'plain short words: ' + f[1]);
  // a day's own flags carry them (the demo and an edited day), next to the labor-rule flags
  const day = { company: 'filifera', region: 'CA', work_date: '2026-10-06', hours_only: false, gusto_total_min: null, shifts: DF_CASES[0][2], worked_min: 0, span_min: 0 };
  eq(C.dayFlags(day, '2026-10-08').map(f => f.code), ['tiny_shift']);
  const ny = { company: 'wtny', region: 'NY', work_date: '2026-10-06', hours_only: false, gusto_total_min: null, shifts: DF_CASES.find(c => c[0].startsWith('a Gusto Rest of 2 h 8 min'))[2], worked_min: 534, span_min: 534 };
  eq(C.dayFlags(ny, '2026-10-08').map(f => f.code), ['no_meal', 'long_rest'], 'New York: no meal on a shift over 6 hours, and the long rest');
});
check('data errors: on 4,000 random made-up days the page and the producer give the same tiny_shift, long_rest and shift_overlap', () => {
  if (!P) { console.log('          (skipped: the producer is not on this machine)'); return true; }
  let seed = 20261024;
  const rnd = k => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * k); };
  const pick = a => a[rnd(a.length)];
  const seen = {};
  for (let i = 0; i < 4000; i++) {
    const co = pick(['filifera', 'slane', 'wafgus', 'wtny']);
    const off = co === 'wtny' ? pick(['-04:00', '-04:00', '-07:00']) : co === 'wafgus' ? pick(['-07:00', '-07:00', '-04:00']) : '-07:00';
    const t = sec => XT('2026-10-06', hmsOf(sec), off);
    const shifts = [];
    for (let k = 1 + rnd(3); k > 0; k--) {
      const a = pick([0, 0, rnd(86400), 86399 - rnd(400), 25200 + rnd(36000), 25200 + rnd(36000)]);
      const len = pick([0, rnd(60), 299, 300, 301, rnd(900), 3600 + rnd(60), rnd(10 * 3600), rnd(10 * 3600)]);
      const b = rnd(6) === 0 ? 86399 : Math.min(a + len, 86399), ho = rnd(15) === 0, open = !ho && rnd(10) === 0;
      const breaks = [];
      for (let j = ho ? 0 : rnd(3); j > 0; j--) {
        const bs = a + rnd(Math.max(1, b - a)), be = rnd(8) === 0 ? null : Math.min(bs + pick([5, 10, 25, 30, 31, 45, 128]) * 60 + rnd(60), 86399);
        const kind = pick(['rest', 'rest', 'meal']);
        breaks.push({ start: t(bs), end: be == null ? null : t(be), min: be == null ? 0 : Math.floor(be / 60) - Math.floor(bs / 60), kind, paid: kind === 'rest', src: 'gusto', open: be == null || rnd(12) === 0 });
      }
      shifts.push({ id: shifts.length && rnd(15) === 0 ? shifts[0].id : 'r' + i + '-' + k, in: ho ? t(0) : t(a), out: ho ? t(86399) : open ? null : t(b),
        span_min: 0, worked_min: ho ? 240 : 0, hours_only: ho, breaks });
    }
    const got = C.dataFlags(shifts, cOpts(co));
    eq(got, P.dataFlags(shifts, pOpts(co)), 'random day ' + i + ' (' + co + ') ' + J(shifts.map(s => [s.in, s.out, s.hours_only])));
    for (const f of got) seen[f.msg.replace(/\d+/g, 'n')] = (seen[f.msg.replace(/\d+/g, 'n')] || 0) + 1;
  }
  const kinds = Object.keys(seen);
  ok(kinds.length >= 7 && kinds.every(k => seen[k] >= 5), 'the random days reach every wording often enough: ' + J(seen));
});

// one made-up person's days as Gusto's API lists the shifts ([date, in, out|null, {off, hoursOnly}]), for the
// producer, and as stored ts_days rows (grouped by Gusto's date, spans in Gusto's minutes), for the page
let fxSeq = 0;
function fxApi(co, list) {
  return list.map(([date, a, b, o]) => {
    const opt = o || {}, off = opt.off || zOff(co), inT = XT(date, a, off), outT = b ? XT(date, b, off) : null;
    return { id: 'fx' + (++fxSeq), date, clockInTimestamp: inT, clockOutTimestamp: outT,
      clockInPlatform: opt.hoursOnly ? null : 'IOS', clockOutPlatform: opt.hoursOnly || !outT ? null : 'IOS',
      durationInMinutes: opt.hoursOnly ? opt.hoursOnly : outT ? Math.floor((Date.parse(outT) - Date.parse(inT)) / 60000) : null,
      breaks: [], firstName: 'Test', lastName: 'Fixture', preferredName: 'Test Fixture', workerType: 'employee', employeeUuid: 'fx-1' };
  });
}
function fxRows(co, list) {
  const { tz, clock } = cOpts(co);
  const gm = t => { const p = C.clockParts(t, tz, clock); return Math.floor(Date.parse(t) / 60000) + (p && p.h === 23 && p.m === 59 && p.s === 59 ? 1 : 0); };
  const byDate = new Map();
  for (const s of fxApi(co, list)) {
    const ho = !s.clockInPlatform, span = s.clockOutTimestamp ? gm(s.clockOutTimestamp) - gm(s.clockInTimestamp) : 0;
    if (!byDate.has(s.date)) byDate.set(s.date, []);
    byDate.get(s.date).push({ id: s.id, in: s.clockInTimestamp, out: s.clockOutTimestamp, span_min: ho ? s.durationInMinutes : span,
      worked_min: ho ? s.durationInMinutes : span, hours_only: ho, breaks: [] });
  }
  return [...byDate].map(([date, shifts]) => ({ id: co + ':fx-1:' + date, company: co, region: C.regionOfCompany(co), employee_uuid: 'fx-1', work_date: date, shifts, flags: [] }));
}
const fxProducer = (co, list, today) => P.buildDays(fxApi(co, list), [{ company: co, employee_uuid: 'fx-1', name: 'Test Fixture', department: 'Test', job_title: null, active: true }],
  null, null, { company: co, today, syncedAt: '2026-10-08T19:00:00.000Z' });
const midOf = r => (r.flags.find(f => f.code === 'midnight_split') || {}).msg;
// [what, company, today, shifts, {date: 'start' | 'cont' | 'cutoff' | 'recut'}] (the producer's own test days)
const MID_CASES = [
  ['a forgotten clock-out: in at 11:50 AM, out the next morning and straight back in', 'slane', '2026-10-08',
    [['2026-10-05', '11:50:29', '23:59:59'], ['2026-10-06', '00:00:00', '08:06:29'], ['2026-10-06', '08:06:33', '16:38:12']], { '2026-10-05': 'start', '2026-10-06': 'cont' }],
  ['over 14 hours in all (9 AM to 2 AM), nothing after', 'filifera', '2026-10-08', [['2026-10-05', '09:00', '23:59:59'], ['2026-10-06', '00:00:00', '02:00']], { '2026-10-05': 'start', '2026-10-06': 'cont' }],
  ['out and back in within 5 minutes, under 14 hours', 'filifera', '2026-10-08',
    [['2026-10-05', '20:00', '23:59:59'], ['2026-10-06', '00:00:00', '07:00:10'], ['2026-10-06', '07:04:00', '15:00']], { '2026-10-05': 'start', '2026-10-06': 'cont' }],
  ['6 minutes later is a new shift', 'filifera', '2026-10-08', [['2026-10-05', '20:00', '23:59:59'], ['2026-10-06', '00:00:00', '07:00:10'], ['2026-10-06', '07:06:10', '15:00']], {}],
  ['still on the clock: each finished day says so, the running piece keeps No clock-out', 'filifera', '2026-10-08',
    [['2026-10-06', '07:00', '23:59:59'], ['2026-10-07', '00:00:00', '23:59:59'], ['2026-10-08', '00:00:00', null]], { '2026-10-06': 'start', '2026-10-07': 'cont' }],
  ['an evening start still running today', 'filifera', '2026-10-08', [['2026-10-07', '17:00', '23:59:59'], ['2026-10-08', '00:00:00', null]], { '2026-10-07': 'start' }],
  ['closed by Gusto at 11:59:59 PM, nothing carried into the next day', 'filifera', '2026-10-08', [['2026-10-05', '14:32:24', '23:59:59'], ['2026-10-06', '14:38:10', '19:17:45']], { '2026-10-05': 'cutoff' }],
  ['... not while that day is still today', 'filifera', '2026-10-05', [['2026-10-05', '14:32:24', '23:59:59']], {}],
  ['an hours-entered day after it is no continuation', 'filifera', '2026-10-08', [['2026-10-05', '16:00', '23:59:59'], ['2026-10-06', '00:00:00', '23:59:59', { hoursOnly: 480 }]], { '2026-10-05': 'cutoff' }],
  ['hours-entered days back to back never chain', 'filifera', '2026-10-08', [['2026-10-06', '00:00:00', '23:59:59', { hoursOnly: 480 }], ['2026-10-07', '00:00:00', '23:59:59', { hoursOnly: 480 }]], {}],
  ['a BA event to 12:21 AM', 'wafgus', '2026-10-08', [['2026-10-05', '18:34', '23:59:59'], ['2026-10-06', '00:00:00', '00:21']], {}],
  ['the 8:54 PM - 12:26 AM night', 'filifera', '2026-10-08', [['2026-10-05', '20:54', '23:59:59'], ['2026-10-06', '00:00:00', '00:26:17']], {}],
  ['an 8 h night shift', 'filifera', '2026-10-08', [['2026-10-05', '20:00', '23:59:59'], ['2026-10-06', '00:00:00', '04:00']], {}],
  ['an overnight entry split by hand at 11:59 PM (no :59 seconds)', 'wtny', '2026-10-08', [['2026-10-05', '15:45', '23:59'], ['2026-10-06', '00:00', '00:45']], {}],
  ['New York, an Eastern shift', 'wtny', '2026-10-08', [['2026-10-05', '11:00', '23:59:59'], ['2026-10-06', '00:00:00', '08:00']], { '2026-10-05': 'start', '2026-10-06': 'cont' }],
  ['New York, a Pacific punch Gusto closed at Pacific midnight', 'wtny', '2026-10-08',
    [['2026-10-05', '14:32:24', '23:59:59', { off: '-07:00' }], ['2026-10-06', '14:38:10', '19:17:45']], { '2026-10-05': 'cutoff' }],
  ['Gusto cut a shift still being worked, back in at 12:01:30 AM (New York)', 'wtny', '2026-10-08', [['2026-10-05', '20:00', '23:59:59'], ['2026-10-06', '00:01:30', '04:00']], { '2026-10-05': 'recut' }],
  ['back in at 12:04:59 AM (California)', 'filifera', '2026-10-08', [['2026-10-05', '20:00', '23:59:59'], ['2026-10-06', '00:04:59', '04:00']], { '2026-10-05': 'recut' }],
  ['back in at 12:05:10 AM is a new shift', 'filifera', '2026-10-08', [['2026-10-05', '20:00', '23:59:59'], ['2026-10-06', '00:05:10', '04:00']], { '2026-10-05': 'cutoff' }],
  ['a chain that ran on keeps its own words', 'filifera', '2026-10-08', [['2026-10-05', '09:00', '23:59:59'], ['2026-10-06', '00:00:00', '02:00'], ['2026-10-06', '02:01', '03:00']], { '2026-10-05': 'start', '2026-10-06': 'cont' }],
];
check('midnight_split: the page\'s chain rule gives the producer\'s flag and words on every made-up day (both days of a forgotten clock-out, never real overnight work)', () => {
  for (const [what, co, today, list, want] of MID_CASES) {
    const rows = fxRows(co, list);
    const m = C.midnightByRow(rows, { todayOf: () => today, known: () => true });
    for (const r of rows) {
      const got = m.get(r.id);
      ok(got && got.sure, what + ' ' + r.work_date + ': every day is known, so the page decides');
      eq(got.flag ? [got.flag.code, got.flag.sev, got.flag.msg] : null, want[r.work_date] ? ['midnight_split', 'warn', C.MIDNIGHT_MSG[want[r.work_date]]] : null, what + ' ' + r.work_date);
    }
    if (P) {
      const prows = fxProducer(co, list, today);
      eq(prows.map(r => [r.work_date, midOf(r) || null]), rows.map(r => [r.work_date, want[r.work_date] ? C.MIDNIGHT_MSG[want[r.work_date]] : null]), what + ' (the producer)');
      // and the page reading the producer's own rows (flags taken off) finds the same
      const pm = C.midnightByRow(prows.map(r => Object.assign({}, r, { flags: [] })), { todayOf: () => today, known: () => true });
      eq(prows.map(r => (pm.get(r.id).flag || {}).msg || null), prows.map(r => midOf(r) || null), what + ' (the page on the producer\'s rows)');
    }
  }
});
check('midnight_split: with days around it missing the page never guesses, it says unsure (and the producer\'s flag stays); a day it can decide alone it decides', () => {
  let unsure = 0, sure = 0;
  for (const [what, co, today, list, want] of MID_CASES) {
    const rows = fxRows(co, list);
    // every run of the days present, the rest of the dates not loaded
    for (let i = 0; i < rows.length; i++) for (let j = i; j < rows.length; j++) {
      const part = rows.slice(i, j + 1), have = new Set(part.map(r => r.work_date));
      const m = C.midnightByRow(part, { todayOf: () => today, known: d => have.has(d) });
      for (const r of part) {
        const got = m.get(r.id);
        if (!got.sure) { unsure++; continue; }
        sure++;
        eq((got.flag || {}).msg || null, want[r.work_date] ? C.MIDNIGHT_MSG[want[r.work_date]] : null, what + ' ' + r.work_date + ' with ' + J([...have]));
      }
    }
  }
  ok(unsure > 10 && sure > 30, 'both kinds happen: ' + J({ unsure, sure }));
  // the day it started is not loaded: the carried-over day cannot say, so the producer's own flag stays
  const rows = fxRows('filifera', [['2026-10-02', '09:00', '23:59:59'], ['2026-10-03', '00:00:00', '07:59:58'], ['2026-10-03', '08:00:01', '12:00']]);
  eq(C.midnightByRow([rows[1]], { todayOf: () => '2026-10-08', known: () => false }).get(rows[1].id), { flag: null, sure: false });
  eq(C.midnightByRow([rows[1]], { todayOf: () => '2026-10-08', known: () => true }).get(rows[1].id).sure, true, 'loaded and empty: no shift the day before');
  // the day after a cut is not loaded: a lone 11:59:59 PM cut could still run on
  const cut = fxRows('filifera', [['2026-10-05', '14:32:24', '23:59:59']]);
  eq(C.midnightByRow(cut, { todayOf: () => '2026-10-08' }).get(cut[0].id).sure, false);
  eq(C.midnightByRow(cut, { todayOf: () => '2026-10-08', known: () => true }).get(cut[0].id).flag.msg, C.MIDNIGHT_MSG.cutoff);
  // a day with no piece at midnight is decided alone
  const plain = fxRows('filifera', [['2026-10-05', '08:00', '16:30']]);
  eq(C.midnightByRow(plain, {}).get(plain[0].id), { flag: null, sure: true });
});
check('midnight_split: on 2,500 random made-up runs of days the page, reading the producer\'s rows, finds exactly the producer\'s flags', () => {
  if (!P) { console.log('          (skipped: the producer is not on this machine)'); return true; }
  let seed = 7243;
  const rnd = k => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * k); };
  const pick = a => a[rnd(a.length)];
  const dates = ['2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07'];
  const seen = {};
  for (let i = 0; i < 2500; i++) {
    const co = pick(['filifera', 'slane', 'wafgus', 'wtny']), today = pick(['2026-10-06', '2026-10-07', '2026-10-08']), list = [];
    for (const d of dates) {
      if (d > today) break;
      const off = co === 'wtny' && rnd(5) === 0 ? '-07:00' : undefined;
      const o = off ? { off } : undefined;
      const hm = sec => hmsOf(sec);
      for (let k = rnd(3); k > 0; k--) {
        const kind = pick(['cut', 'cut', 'cont', 'cont', 'day', 'ho', 'after']);
        if (kind === 'cut') list.push([d, hm(pick([28800, 39600, 54000, 64800, 72000, 79200]) + rnd(3600)), '23:59:59', o]);
        else if (kind === 'cont') list.push([d, '00:00:00', pick(['00:21:00', '02:00:00', '04:00:00', '07:00:10', '08:06:29', '23:59:59', null, null]), o]);
        else if (kind === 'day') list.push([d, hm(25200 + rnd(7200)), hm(46800 + rnd(18000)), o]);
        else if (kind === 'ho') list.push([d, '00:00:00', '23:59:59', { hoursOnly: 240 + rnd(240) }]);
        else list.push([d, hm(pick([0, 30, 89, 299, 301, 400]) + pick([0, 1260, 25200, 29170])), hm(57600 + rnd(3600)), o]);   // just after midnight or just after a morning clock-out
      }
    }
    if (!list.length) continue;
    const prows = fxProducer(co, list, today);
    const pm = C.midnightByRow(prows.map(r => Object.assign({}, r, { flags: [] })), { todayOf: () => today, known: () => true });
    for (const r of prows) {
      const got = pm.get(r.id);
      ok(got.sure, 'random run ' + i + ' ' + r.work_date + ': decided');
      eq((got.flag || {}).msg || null, midOf(r) || null, 'random run ' + i + ' (' + co + ', today ' + today + ') ' + r.work_date + ' ' + J(list));
      if (got.flag) seen[got.flag.msg] = (seen[got.flag.msg] || 0) + 1;
    }
  }
  ok(Object.keys(seen).length === 4 && Object.values(seen).every(n => n >= 5), 'every wording comes up: ' + J(seen));
});
// the demo's days as Gusto's API lists them, for the producer's buildDays (one entry per shift, on its row's date)
const demoApi = rows => rows.flatMap(r => r.shifts.map(s => ({ id: s.id, date: r.work_date, clockInTimestamp: s.in, clockOutTimestamp: s.out,
  clockInPlatform: s.hours_only ? null : 'IOS', clockOutPlatform: s.hours_only || !s.out ? null : 'IOS',
  durationInMinutes: s.hours_only ? s.worked_min : s.out ? Math.floor((Date.parse(s.out) - Date.parse(s.in)) / 60000) : null,
  breaks: s.breaks.map((b, i) => ({ uuid: s.id + '-' + i, startTime: b.start, endTime: b.end })),
  firstName: r.employee_name.split(' ')[0], lastName: r.employee_name.split(' ')[1], workerType: 'employee', employeeUuid: r.employee_uuid })));
check('demo: the data-error flags come from the made-up scenarios, in the producer\'s words, and the producer reading the demo days agrees', () => {
  const by = (name, code) => demo.rows.filter(r => r.employee_name === name && r.flags.some(f => f.code === code));
  const msgs = (name, code) => by(name, code).map(r => r.flags.find(f => f.code === code).msg);
  eq(msgs('Pepper Moonwhistle', 'tiny_shift'), [RETAP1], 'a re-tap after the day\'s shift');
  eq(msgs('Bramble Featherstone', 'tiny_shift'), [ALONE1], 'a New York day whose only shift is a tap');
  eq(msgs('Oakley Whistledown', 'shift_overlap'), [OVERLAP], 'a second shift typed over the first');
  eq(msgs('Dewberry Quillon', 'long_rest'), ['Rest of 1 h 8 min: was it ever ended?'], 'a New York rest Gusto labelled, over an hour');
  eq(msgs('Cedar Puddlejump', 'midnight_split'), [C.MIDNIGHT_MSG.start, C.MIDNIGHT_MSG.cont], 'a forgotten clock-out, both days');
  const cedar = by('Cedar Puddlejump', 'midnight_split');
  eq(C.addDays(cedar[0].work_date, 1), cedar[1].work_date, 'the next day');
  ok(cedar[0].shifts[0].out.includes('T23:59:59-0') && cedar[1].shifts[0].in.includes('T00:00:00-0'), 'Gusto\'s own 11:59:59 PM and 12:00:00 AM');
  eq(cedar[0].span_min, 1440 - 690, 'the 11:59:59 PM clock-out counts as midnight');
  ok(cedar[1].work_date < demo.todays.CA, 'both days are over');
  eq(msgs('Linden Fogsworth', 'long_meal'), ['Unpaid meal of 2 h 30 min: was the clock-in after it missed?'], 'back from lunch without clocking in (long_meal, 2026-11-09)');
  // (Marigold Puddleby: the clock-in tap of 2026-11-09, a forgotten clock-out too)
  const strays = demo.rows.filter(r => r.flags.some(f => DATA_CODES.includes(f.code)) && !['Pepper Moonwhistle', 'Bramble Featherstone', 'Oakley Whistledown', 'Dewberry Quillon', 'Cedar Puddlejump', 'Marigold Puddleby', 'Linden Fogsworth', 'Mulberry Fiddlesticks'].includes(r.employee_name));
  eq(strays.map(r => r.id), [], 'no data-error flag on an ordinary made-up day');
  if (!P) return;
  // the producer on the demo's own days: its dataFlags on each row, and its midnight pass on the shifts given back as Gusto lists them
  for (const r of demo.rows) eq(C.dataFlags(r.shifts, cOpts(r.company)), P.dataFlags(r.shifts, pOpts(r.company)), r.id);
  for (const co of ALL_COS) {
    const rows = demo.rows.filter(r => r.company === co);
    const today = demo.todays[C.regionOfCompany(co)];
    const prows = P.buildDays(demoApi(rows), demo.people.filter(p => p.company === co), null, null, { company: co, today, syncedAt: '2026-10-08T19:00:00.000Z' });
    const pmid = new Map(prows.map(r => [r.id, midOf(r) || null]));
    for (const r of rows) eq((r.flags.find(f => f.code === 'midnight_split') || {}).msg || null, pmid.get(r.id), r.id + ' midnight_split (the producer)');
    eq(prows.map(r => r.id).sort(), rows.map(r => r.id).sort(), co + ': the producer builds the same days');
  }
});
// Review 2026-10-24: the demo's forgotten clock-out used to be clocked out on arrival the next morning and straight back
// in. The demo judges meals and rests one calendar day at a time, the producer judges the 12:00 AM piece with the day
// before, so the next day showed Late meal, No 2nd meal and Missing rest pills the producer never writes there. Its two
// parts also had two ids, so the demo editor took a change Gusto (and the live board) refuses.
check('demo: the forgotten clock-out shows on both days exactly the pills the producer writes, meals and rests included, whenever it is opened; its two parts carry one Gusto id, so the editor refuses a change to either, as the live board does', () => {
  const me = { email: 'demo.owner@wizardtrees.com', is_admin: true };
  let builds = 0, compared = 0;
  for (let i = 0; i < 14 * 24; i += 13) {          // every hour of the day once, on every weekday, over two weeks
    const t = Date.parse(NOW) + i * 3600000, d = D.build(t), today = d.todays.CA;
    const cedar = d.rows.filter(r => r.employee_name === 'Cedar Puddlejump' && r.flags.some(f => f.code === 'midnight_split'));
    const at = ' (opened ' + new Date(t).toISOString() + ')';
    if (P) {
      const co = 'slane', mine = d.rows.filter(r => r.company === co);
      const prows = P.buildDays(demoApi(mine), d.people.filter(p => p.company === co), null, null, { company: co, today, syncedAt: '2026-10-08T19:00:00.000Z' });
      for (const r of cedar) { eq(r.flags, (prows.find(x => x.id === r.id) || {}).flags, r.id + ' (the producer)' + at); compared++; }
    }
    eq(cedar.map(r => r.flags), ['start', 'cont'].map(k => [{ code: 'midnight_split', sev: 'warn', msg: C.MIDNIGHT_MSG[k] }]), 'the forgotten clock-out\'s two days carry only the midnight pill' + at);
    eq(C.addDays(cedar[0].work_date, 1), cedar[1].work_date, 'the next day' + at);
    ok(cedar[1].work_date < today, 'both days are over' + at);
    ok(cedar[0].span_min + cedar[1].span_min > 840 && cedar.every(r => r.span_min <= 840), 'over 14 hours in all, neither day over 14 on its own' + at);
    const [a, b] = cedar.map(r => r.shifts);
    ok(a.length === 1 && b.length === 1 && a[0].id === b[0].id, 'one Gusto id for both parts' + at);
    ok(d.rows.every(r => r === cedar[0] || r === cedar[1] || !r.shifts.some(s => s.id === a[0].id)), 'and on no other day' + at);
    builds++;
  }
  ok(builds === 26, 'builds: ' + builds);
  if (P) ok(compared === 52, 'compared with the producer: ' + compared);
  // the editor (2026-10-25): a real end on the 11:59:59 PM part fixes both days; the next day's 12:00 AM part is carried over
  // (read-only, fixed on the day before); deleting the first part would take both days
  const rows = demo.rows.filter(r => r.employee_name === 'Cedar Puddlejump');
  const [mon, tue] = rows.filter(r => r.flags.some(f => f.code === 'midnight_split'));
  const nbOf = raw => rows.filter(r => r.work_date === C.addDays(raw.work_date, -1) || r.work_date === C.addDays(raw.work_date, 1))
    .flatMap(r => r.shifts.filter(s => !s.hours_only && s.in).map(s => ({ id: String(s.id), in: s.in, out: s.out || null, date: r.work_date, breaks: s.breaks || [] })));
  const ctx = { today: demo.todays.CA, now: Date.parse(NOW), midnight: { fix: true, end: true } };   // an admin's editor
  for (const raw of [mon, tue]) ok(C.canEditDate(raw.work_date, demo.todays.CA), raw.work_date + ' is inside the editable window');
  const en = C.editorEntries(mon, mon, [], me, Object.assign({ neighbors: nbOf(mon) }, ctx));
  eq([en[0].readonly || null, en[0].split.role], [null, 'first'], 'the first day: open for its real end');
  const lastBrk = Math.max(...en[0].breaks.map(b => +b.endT.slice(0, 2) * 60 + +b.endT.slice(3)));
  const endT = String(Math.floor((lastBrk + 30) / 60)).padStart(2, '0') + ':' + String((lastBrk + 30) % 60).padStart(2, '0');
  en[0].outT = endT;
  const pm = C.editPlan(mon, en, {});
  eq(pm.errors, {}, 'a real end after its breaks (' + endT + ') goes');
  eq(pm.ops.map(o => [o.action, o.shift_id]), [['update', String(mon.shifts[0].id)]]);
  const gone = C.editorEntries(mon, mon, [], me, Object.assign({ neighbors: nbOf(mon) }, ctx)); gone[0].del = true;
  eq(Object.values(C.editPlan(mon, gone, {}).errors).flat().map(e => e.code), ['split_delete'], 'deleting it is refused');
  const te = C.editorEntries(tue, tue, [], me, Object.assign({ neighbors: nbOf(tue) }, ctx));
  eq(te.map(e => e.readonly || null), ['carried'], tue.work_date + ': carried over, read-only');
});

// a made-up person over midnight: Mon 10/5 in at 11:50 AM, never out; Gusto split it at midnight; out Tue morning and straight back in
const MT = (date, t) => XT(date, t, '-07:00');
function MSH(id, date, a, b, breaks) {
  const gm = t => C.gustoMinute(t, C.TZ), inT = MT(date, a), outT = b ? MT(date, b) : null;
  const bs = (breaks || []).map(([s, e, kind]) => ({ start: MT(date, s), end: MT(date, e), min: gm(MT(date, e)) - gm(MT(date, s)), kind, paid: kind === 'rest', src: 'gusto', open: false }));
  const span = outT ? gm(outT) - gm(inT) : 0;
  return { id, in: inT, out: outT, span_min: span, worked_min: outT ? span - bs.filter(x => !x.paid).reduce((a, x) => a + x.min, 0) : 0, hours_only: false, breaks: bs };
}
function MROW(date, shifts, flags) {
  const all = shifts.flatMap(s => s.breaks), sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
  return C.normRow({ id: 'filifera:m1:' + date, company: 'filifera', region: 'CA', employee_uuid: 'm1', employee_name: 'Test Midnight', department: 'Trim', job_title: 'Tester',
    work_date: date, first_in: shifts[0].in, last_out: shifts[shifts.length - 1].out, shifts, span_min: sum(shifts, s => s.span_min), worked_min: sum(shifts, s => s.worked_min),
    paid_break_min: sum(all.filter(b => b.paid), b => b.min), unpaid_break_min: sum(all.filter(b => !b.paid), b => b.min), reg_min: 480, ot_min: 0, dt_min: 0, ot_src: 'gusto',
    label_src: 'gusto', gusto_total_min: null, approval: null, note: null, flags: flags || [], open: shifts.some(s => !s.out), hours_only: false, synced_at: '2026-10-07T12:00:00Z' });
}
const MFLAG = k => ({ code: 'midnight_split', sev: 'warn', msg: C.MIDNIGHT_MSG[k] });
const M5 = MSH('m5', '2026-10-05', '11:50:29', '23:59:59', [['14:00', '14:10', 'rest'], ['17:00', '17:30', 'meal'], ['20:00', '20:10', 'rest']]);
const M6A = MSH('m6a', '2026-10-06', '00:00:00', '08:06:29'), M6B = MSH('m6b', '2026-10-06', '08:06:33', '16:38:12', [['10:00', '10:10', 'rest'], ['12:00', '12:30', 'meal'], ['14:00', '14:10', 'rest']]);
const MDAY5 = MROW('2026-10-05', [M5], [MFLAG('start'), { code: 'few_rest', sev: 'info', msg: 'm' }]);
const MDAY6 = MROW('2026-10-06', [M6A, M6B], [MFLAG('cont'), { code: 'long_day', sev: 'warn', msg: 'Over 14 hours, check for a missed clock-out' }]);
const MED = (row, s, o) => ED(Object.assign({ day_id: row.id, employee_uuid: 'm1', work_date: row.work_date, shift_id: s ? s.id : null, before: s ? C.shiftSnap(s) : null }, o));
const MFIX = MED(MDAY5, M5, { id: 'mx1', times_status: 'pending', after: { in: M5.in, out: MT('2026-10-05', '20:30'), breaks: C.snapBreaks(M5.breaks) } });          // out at 8:30 PM
const MBRK = MED(MDAY5, M5, { id: 'mx2', breaks_status: 'pending', after: { in: M5.in, out: M5.out, breaks: C.snapBreaks(M5.breaks.concat([{ start: MT('2026-10-05', '22:00'), end: MT('2026-10-05', '22:10'), kind: 'rest' }])) } });
const MDEL = MED(MDAY6, M6A, { id: 'mx3', action: 'delete', after: null, breaks_status: 'pending' });
const MLATE = MED(MDAY6, M6B, { id: 'mx4', breaks_status: 'pending', after: { in: M6B.in, out: M6B.out, breaks: C.snapBreaks(M6B.breaks.concat([{ start: MT('2026-10-06', '15:00'), end: MT('2026-10-06', '15:10'), kind: 'rest' }])) } });
const OVR = (rows, edits, known) => C.overlayRows(rows, edits, { todayOf: () => '2026-10-08', known: known || (() => true) });
const midMsg = r => (r.flags.find(f => f.code === 'midnight_split') || {}).msg || null;
check('overlay: a changed day keeps the producer\'s midnight_split while it still runs into midnight, and loses it once it no longer does', () => {
  const kept = OV(MDAY5, [MBRK]);
  ok(kept !== MDAY5 && kept.edit.pending.length === 1, 'the change shows');
  eq(midMsg(kept), C.MIDNIGHT_MSG.start, 'a rest added: the day still ends at 11:59:59 PM, so the flag stays (it used to drop until the next sync)');
  ok(kept.flags.filter(f => f.code === 'midnight_split').length === 1, 'once');
  eq(midMsg(OV(MDAY5, [MFIX])), null, 'the end fixed to 8:30 PM: nothing at midnight any more');
  eq(midMsg(OV(MDAY6, [MLATE])), C.MIDNIGHT_MSG.cont, 'the carried-over day, a rest added to its later shift');
  eq(midMsg(OV(MDAY6, [MDEL])), null, 'the 12:00 AM piece deleted');
});
check('overlay across days: fixing a forgotten clock-out clears both days; deleting the 12:00 AM piece leaves an 11:59 PM cut-off; a day next to one not loaded keeps the producer\'s flag', () => {
  // the end fixed on Monday: Tuesday (no change of its own) is no longer carried over
  let out = OVR([MDAY5, MDAY6], new Map([[MDAY5.id, [MFIX]]]));
  eq(out.map(midMsg), [null, null]);
  ok(out[1] !== MDAY6 && out[1].shifts === MDAY6.shifts && !out[1].edit, 'Tuesday: Gusto\'s shifts, a new flag list, no edit pill');
  eq(out[1].flags.map(f => f.code), ['long_day'], 'Tuesday keeps its other flags');
  // a rest added on Monday changes nothing at midnight: both keep the producer's own words
  out = OVR([MDAY5, MDAY6], new Map([[MDAY5.id, [MBRK]]]));
  eq(out.map(midMsg), [C.MIDNIGHT_MSG.start, C.MIDNIGHT_MSG.cont]);
  ok(out[1] === MDAY6, 'Tuesday is the very same row');
  // Tuesday's 12:00 AM piece deleted: Monday is a lone cut-off at 11:59:59 PM
  out = OVR([MDAY5, MDAY6], [MDEL]);
  eq(out.map(midMsg), [C.MIDNIGHT_MSG.cutoff, null]);
  // Tuesday not loaded: Monday cannot tell, so it keeps the producer's flag (and so does a change that leaves midnight alone)
  eq(OVR([MDAY5], [MBRK], d => d === '2026-10-05').map(midMsg), [C.MIDNIGHT_MSG.start]);
  // Monday not loaded: Tuesday cannot tell whether its 12:00 AM piece was carried over
  eq(OVR([MDAY6], [MLATE], d => d === '2026-10-06').map(midMsg), [C.MIDNIGHT_MSG.cont]);
  eq(OVR([MDAY6], [MDEL], d => d === '2026-10-06').map(midMsg), [null], 'the piece itself deleted: nothing left at midnight');
  // a day the change did not move keeps the producer's own words, even where the page would word it otherwise
  const odd = MROW('2026-10-05', [M5], [MFLAG('cutoff')]);
  eq(OVR([odd, MDAY6], [MLATE]).map(midMsg), [C.MIDNIGHT_MSG.cutoff, C.MIDNIGHT_MSG.cont]);
  // nobody's days move: every row is the same object, in order
  const plain = [MDAY5, MDAY6, edRow([ED_S1])];
  const same = OVR(plain, new Map());
  ok(same.length === 3 && same.every((r, i) => r === plain[i]), 'untouched');
  // a change on one person never moves another person's flags
  const other = Object.assign({}, MDAY6, { id: 'filifera:m2:2026-10-06', employee_uuid: 'm2' });
  ok(OVR([MDAY5, other], new Map([[MDAY5.id, [MFIX]]]))[1] === other, 'another person');
  // the demo's own changes: rows of people without one are the very same objects
  const idx = new Map(); for (const e of demo.edits) { if (!idx.has(e.day_id)) idx.set(e.day_id, []); idx.get(e.day_id).push(e); }
  const rows = demo.rows.map(r => C.normRow(r)), shown = C.overlayRows(rows, idx, { todayOf: r => demo.todays[r.region], known: () => true });
  const edited = new Set(demo.edits.map(e => e.company + ':' + e.employee_uuid));
  ok(rows.every((r, i) => edited.has(r.company + ':' + r.employee_uuid) || shown[i] === r), 'untouched demo rows');
  ok(rows.every((r, i) => !idx.has(r.id) || J(shown[i]) === J(C.overlayDay(r, idx.get(r.id), { today: demo.todays[r.region] }))), 'a changed demo day is overlayDay\'s');
});
check('overlay: tiny_shift, long_rest and shift_overlap follow the edited day (they used to drop until the next sync)', () => {
  const tap = ES('t1', '15:31', '15:32');
  const r = edRow([ED_S1, tap], { flags: [{ code: 'tiny_shift', sev: 'warn', msg: RETAP1 }] });
  const withRest = OV(r, [ED({ breaks_status: 'pending', after: AFTER('07:00', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal'], ['13:30', '13:40', 'rest']]) })]);
  eq(withRest.flags.filter(f => DATA_CODES.includes(f.code)), [{ code: 'tiny_shift', sev: 'warn', msg: RETAP1 }], 'a rest added elsewhere: the tap is still there');
  const gone = OV(r, [ED({ id: 'x2', shift_id: 't1', action: 'delete', before: C.shiftSnap(tap), after: null, breaks_status: 'pending' })]);
  eq(gone.flags.filter(f => DATA_CODES.includes(f.code)), [], 'the tap deleted');
  const long = OV(edRow([ED_S1]), [ED({ breaks_status: 'pending', after: AFTER('07:00', '15:30', [['09:00', '09:45', 'rest'], ['11:30', '12:00', 'meal']]) })]);
  eq(long.flags.filter(f => DATA_CODES.includes(f.code)).map(f => [f.code, f.msg]), [['long_rest', 'Rest of 45 min: was it ever ended?']], 'a rest typed at 45 min');
  const over = OV(edRow([ED_S1]), [ED({ id: 'a9', shift_id: null, action: 'add', before: null, after: AFTER('15:00', '18:00'), times_status: 'pending' })]);
  eq(over.flags.filter(f => DATA_CODES.includes(f.code)).map(f => [f.code, f.msg]), [['shift_overlap', OVERLAP]], 'a shift added over the day\'s');
  const nyRow = edRow([ES('n1', '05:00', '13:00', [EB('07:00', '07:10', 'rest'), EB('09:00', '09:30', 'meal')])], { id: 'wtny:e1:2026-10-06', company: 'wtny', region: 'NY' });
  const nyEd = OV(nyRow, [ED({ day_id: 'wtny:e1:2026-10-06', company: 'wtny', region: 'NY', shift_id: 'n1', before: C.shiftSnap(nyRow.shifts[0]), breaks_status: 'pending',
    after: AFTER('05:00', '13:00', [['07:00', '08:20', 'rest'], ['09:00', '09:30', 'meal']]) })]);
  eq(nyEd.flags.map(f => [f.code, f.msg]), [['long_rest', 'Rest of 1 h 20 min: was it ever ended?']], 'New York too');
});

// ---------------------------------------------------------------------------------------------
// 2026-10-25 (Gianni: "I feel like we shouldn't have this many needs a look notices")
// ---------------------------------------------------------------------------------------------
check('out of state: a person clocking in in another zone keeps California break flags as notes on every day, and the editor pushes no California breaks', () => {
  const ET = t => '2026-10-17T' + t + ':00-04:00';
  const sh = { id: 'f1', in: ET('12:00'), out: ET('22:30'), span_min: 630, worked_min: 630, hours_only: false, breaks: [] };
  // the producer decided it over the person's days (personAway) and marked each of them with other_zone
  const ZF = { code: 'other_zone', sev: 'info', msg: 'Clocks in on Eastern time, not Pacific: California break rules are shown as notes only' };
  const raw = edRow([sh], { id: 'wafgus:e2:2026-10-17', company: 'wafgus', work_date: '2026-10-17', flags: [ZF] });
  ok(C.rowAway(raw) && !C.rowAway(edRow([sh], { company: 'wafgus' })), 'the board reads the producer\'s flag, never one day\'s punches');
  eq([C.flagLabel(ZF), C.flagSev({ code: 'other_zone' })], ['Other time zone', 'info']);
  const flags = C.dayFlags(raw, '2026-10-25');
  eq(flags.filter(f => C.AWAY_CODES.includes(f.code)).map(f => [f.code, f.sev]), [['no_meal', 'info'], ['no_second_meal', 'info'], ['few_rest', 'info']]);
  ok(flags.filter(f => C.AWAY_CODES.includes(f.code)).every(f => f.msg.endsWith(C.AWAY_NOTE)), 'each says why');
  ok(!C.hasWarn(Object.assign({}, raw, { flags: flags.concat([ZF]) })), 'no red on the board');
  // (review F13) a changed time is written on the row's Pacific offset: the day stays the person's, notes not warnings
  const me = { email: 'm@wizardtrees.com', is_admin: true }, at = { today: '2026-10-21', now: Date.parse('2026-10-21T18:00:00Z') };
  const moved = C.overlayDay(raw, [{ id: 'z1', day_id: raw.id, company: 'wafgus', region: 'CA', work_date: raw.work_date, shift_id: 'f1', action: 'update',
    before: C.shiftSnap(sh), after: { in: '2026-10-17T08:30:00-07:00', out: sh.out, breaks: [] }, times_status: 'pending', breaks_status: 'none',
    created_by: 'm@wizardtrees.com', created_at: '2026-10-17T20:00:00Z' }], { today: '2026-10-21' });
  ok(moved.shifts[0].in.endsWith('-07:00'), 'the overlay writes the new start on Pacific time');
  eq(moved.flags.filter(f => C.AWAY_CODES.includes(f.code)).map(f => f.sev).filter(v => v === 'warn'), [], 'still notes after the edit');
  ok(moved.flags.some(f => f.code === 'other_zone'), 'the person\'s note stays');
  // without the producer's flag (a California person with one oddly stamped day): California's rules, in red
  const plain = edRow([sh], { id: 'wafgus:e3:2026-10-17', company: 'wafgus', work_date: '2026-10-17' });
  const pf = C.dayFlags(plain, '2026-10-25').filter(f => C.AWAY_CODES.includes(f.code));
  ok(pf.some(f => f.code === 'no_meal' && f.sev === 'warn') && pf.every(f => !f.msg.endsWith(C.AWAY_NOTE)), J(pf));
  // the producer writes the same flags for the same person (~/gusto-sync/ca-ts-core.mjs, on the Mac that has it)
  if (P && P.personAway) {
    const mk = (id, date, i, o) => ({ id, date, clockInTimestamp: date + 'T' + i + ':00-04:00', clockOutTimestamp: date + 'T' + o + ':00-04:00', clockInPlatform: 'IOS',
      durationInMinutes: Math.round((Date.parse(date + 'T' + o + ':00-04:00') - Date.parse(date + 'T' + i + ':00-04:00')) / 60000), breaks: [],
      firstName: 'Fl', lastName: 'Test', workerType: 'employee', employeeUuid: 'e2' });
    const prows = P.buildDays([mk('f1', '2026-10-17', '12:00', '22:30'), mk('f2', '2026-10-19', '09:00', '13:00')], [{ company: 'wafgus', employee_uuid: 'e2', name: 'Fl Test', department: 'D' }], null, null,
      { company: 'wafgus', today: '2026-10-25' });
    const prow = prows.find(r => r.work_date === '2026-10-17');
    eq(prow.flags.filter(f => C.AWAY_CODES.includes(f.code)).map(f => [f.code, f.sev, f.msg.endsWith(C.AWAY_NOTE)]), [['no_meal', 'info', true], ['no_second_meal', 'info', true], ['few_rest', 'info', true]], 'the producer agrees');
    for (const r of prows) eq(r.flags.filter(f => f.code === 'other_zone'), [ZF], 'every day of the person carries the note: ' + r.work_date);
    eq(P.AWAY_NOTE, C.AWAY_NOTE, 'the same words');
    ok(P.FLAG_ORDER.includes('other_zone') && C.FLAG_CODES.includes('other_zone'), 'both know the code');
  }
  // the editor: no Missing line, no Add missing breaks, + Add break comes blank (and the page shows none), even on a day
  // with no Gusto punch of its own (review F13: a missed clock-in day) and after a time was changed here
  const en = C.editorEntries(raw, raw, [], me, at), ctx = { date: raw.work_date, tz: C.TZ, company: 'wafgus', region: 'CA', away: true };
  eq(C.editorBreakStatus(en, ctx), { state: 'away', items: [], tone: 'info', text: C.AWAY_EDITOR_TEXT });
  ok(/Add or retype breaks for this person in Gusto/.test(C.AWAY_EDITOR_TEXT) && !/[–—]/.test(C.AWAY_EDITOR_TEXT), 'it says where breaks go (review F14)');
  eq(C.missingBreakAdds(en, ctx), []);
  eq(C.suggestBreak(en, en[0].key, ctx), { startT: '', endT: '', kind: 'rest', orig: null });
  const empty = edRow([], { id: 'wafgus:e2:2026-10-18', company: 'wafgus', work_date: '2026-10-18', flags: [ZF] });
  const added = C.editorEntries(empty, empty, [], me, at).concat([Object.assign(C.newEntry('n1'), { inT: '09:00', outT: '19:30' })]);
  const ectx = { date: empty.work_date, tz: C.TZ, company: 'wafgus', region: 'CA', away: C.rowAway(empty) };
  eq([C.editorBreakStatus(added, ectx).state, C.missingBreakAdds(added, ectx)], ['away', []], 'a missed clock-in day for the person');
  eq(C.editorBreakStatus(added, Object.assign({}, ectx, { away: false })).state, 'missing', 'the same day for anyone else: California rules');
  // the page tells the editor from the producer's flag, and the shift has no + Add break for such a person
  ok(/away: region !== 'NY' && C\.rowAway\(raw\)/.test(appFn('edCtx')), 'edCtx reads the person\'s flag');
  ok(/const away = !!raw && edCtx\(raw, tz\)\.away;/.test(appFn('entryHtml')) && /\$\{away \? h`<span class="faint ed-none">Add breaks for this person in Gusto\.<\/span>`/.test(appFn('entryHtml')), 'no + Add break for them');
  ok(!/punchAway/.test(src), 'no day-by-day guess left on the page');
});
check('Needs a look that the timesheet sync cleared (supabase/ts-edits-clear.sql) reads Cleared, with the reason, and is history', () => {
  const e = { id: 'c1', day_id: 'filifera:e1:2026-10-06', company: 'filifera', region: 'CA', work_date: '2026-10-06', shift_id: 's1', action: 'update',
    before: C.shiftSnap(ED_S1), after: AFTER('07:00', '15:00'), times_status: 'cancelled', breaks_status: 'none', times_error: 'Gusto already sent the hours for Sat Oct 10 to Fri Oct 23 to payroll',
    created_by: 'm@wizardtrees.com', created_at: '2026-10-07T15:00:00Z', cancelled_by: 'gusto-sync', cancelled_at: '2026-10-08T02:00:00Z', cancel_reason: 'Gusto now matches: Gusto reads as this change asked (7:00 AM to 3:00 PM)' };
  eq([C.editStatus(e), C.editShownStatus(e, new Set()), C.EDIT_STATUS_WORDS.cleared, C.CLEARED_BY], ['cancelled', 'cleared', 'Cleared', 'gusto-sync']);
  eq(C.editPartLines(e, C.TZ, Date.parse('2026-10-08T03:00:00Z')), ['Cleared automatically: Gusto now matches: Gusto reads as this change asked (7:00 AM to 3:00 PM)']);
  eq(C.editPartLines(Object.assign({}, e, { cancel_reason: null }), C.TZ, Date.parse('2026-10-08T03:00:00Z')), ['Cleared automatically: Gusto settled it'], 'before the column exists');
  eq(C.editShownStatus(Object.assign({}, e, { cancelled_by: 'm@wizardtrees.com' }), new Set()), 'cancelled', 'a manager\'s Clear stays Cancelled');
  const ov = C.overlayDay(edRow([ED_S1]), [e], { today: '2026-10-21' });
  ok(!(ov.edit && ov.edit.attention.length), 'no Needs a look pill on the board');
  const still = C.overlayDay(edRow([ED_S1]), [Object.assign({}, e, { times_status: 'conflict', cancelled_by: null, cancelled_at: null, cancel_reason: null })], { today: '2026-10-21' });
  eq(still.edit.attention.length, 1, 'while it needed a look, it had one');
  ok(/st === 'cleared'/.test(src.match(/const oldEdit = [^\n]+/)[0]) && /cleared: 'flag ecanc'/.test(src), 'muted in the history, a grey pill');
});

check('pay periods Gusto closed take no change; one sent to payroll warns; Missed payroll has its own list with Done (Gianni 2026-10-27)', () => {
  const cos = [
    { key: 'filifera', pay_periods: [
      { start: '2026-10-10', end: '2026-10-23', schedule: '77', closed: true, why: 'processed', sent_at: '2026-10-24T15:20:14+00:00', processed_at: null },
      { start: '2026-10-24', end: '2026-11-06', schedule: '77', closed: false, why: null, sent_at: null, processed_at: null }] },
    { key: 'slane', pay_periods: [
      { start: '2026-10-10', end: '2026-10-23', schedule: '1', closed: false, why: null, sent_at: '2026-10-24T15:20:14+00:00', processed_at: null }] },
    { key: 'wafgus', pay_periods: [
      { start: '2026-10-10', end: '2026-10-23', schedule: '1', closed: true, why: 'PAYROLL_PROCESSED' },
      { start: '2026-10-10', end: '2026-10-23', schedule: '2', closed: false }] },
    { key: 'imperial', pay_periods: null },
  ];
  eq(C.periodState(cos, 'filifera', '2026-10-19'), { closed: true, why: 'processed', start: '2026-10-10', end: '2026-10-23', sentAt: null });
  eq(C.periodState(cos, 'filifera', '2026-10-26'), { closed: false, why: null, start: '2026-10-24', end: '2026-11-06', sentAt: null });
  eq(C.periodState(cos, 'slane', '2026-10-23'), { closed: false, why: null, start: '2026-10-10', end: '2026-10-23', sentAt: '2026-10-24T15:20:14+00:00' });
  eq(C.periodState(cos, 'wafgus', '2026-10-19').closed, false, 'one schedule still open keeps the day open, as the server');
  eq([C.periodState(cos, 'imperial', '2026-10-19'), C.periodState(cos, 'nope', '2026-10-19'), C.periodState(cos, 'filifera', '2026-10-09'), C.periodState(cos, 'filifera', 'x')], [null, null, null, null]);
  eq(C.periodClosedText(C.periodState(cos, 'filifera', '2026-10-19')), 'Payroll for Sat, Oct 10 to Fri, Oct 23 has already been processed in Gusto, so this day can no longer be changed here. Fix it in Gusto, or have the hours added to the next payroll');
  ok(/^Gusto has locked the Sat, Oct 10 to Fri, Oct 23 pay period, so this day/.test(C.periodClosedText({ closed: true, why: 'PAYROLL_PROCESSED', start: '2026-10-10', end: '2026-10-23' })), 'locked words');
  const app = block('ts-app');
  ok(/if \(periodClosed\(raw\)\) return C\.periodClosedText\(rowPeriod\(raw\)\);/.test(appFn('noEditMsg')), 'a closed day says why Edit is not offered');
  ok(/ps && ps\.sentAt/.test(appFn('periodHint')) && /Gusto sent this pay period's hours to payroll on/.test(appFn('periodHint')), 'the editor warns when the hours went to payroll');
  ok(/fetchAll\(\(\) => sb\.from\('ts_companies'\)\.select\('\*'\)/.test(app), 'pay_periods come with ts_companies');
  if (fs.existsSync(path.join(ROOT, 'supabase', 'ts-pay-periods.sql'))) {
    const sql = fs.readFileSync(path.join(ROOT, 'supabase', 'ts-pay-periods.sql'), 'utf8');
    ok(/before insert on public\.ts_edits/.test(sql) && /has already been processed in Gusto, so this day can no longer be changed here\. Fix it in Gusto, or have the hours added to the next payroll/.test(sql), 'the server refuses the same days with the same words');
  }
  // Missed payroll
  const base = { id: 'm1', day_id: 'x', times_status: 'conflict', breaks_status: 'none', times_error: 'Payroll for Sat Oct 10 to Fri Oct 23 has already been processed in Gusto', breaks_error: null, cancelled_at: null };
  eq([C.isMissedEdit(base), C.isMissedEdit(Object.assign({}, base, { times_error: 'Gusto already sent the hours for Sat Oct 10 to Fri Oct 23 to payroll (2026-10-24); change them in Gusto' })),
    C.isMissedEdit(Object.assign({}, base, { cancelled_at: '2026-10-27T00:00:00Z', cancelled_by: 'gianni@wizardtrees.com', times_status: 'cancelled' })),
    C.isMissedEdit(Object.assign({}, base, { times_status: 'none', breaks_status: 'failed', times_error: null, breaks_error: 'Gusto marks Mon Oct 19 as already paid (partly locked)' }))], [true, false, false, true]);
  eq(C.EDIT_STATUS_WORDS.missed, 'Missed payroll');
  ok(/^Missed payroll: Gusto had already processed this payroll/.test(C.editTip(base, C.TZ, Date.now())), 'the pill bubble says Missed payroll');
  const ea = appFn('editsAdminHtml');
  ok(/\['missed', 'Missed payroll'\]/.test(ea) && /const list = f === 'missed' \? missed : inRange\.filter\(F\[f\]\);/.test(ea), 'Admin > Edits has a Missed payroll filter over every date');
  ok(/done \? 'Done' : clear \? 'Clear' : 'Cancel'/.test(appFn('editAdminRow')) && /A\.ePick === e\.id \? ' picked' : ''/.test(appFn('editAdminRow')), 'Done on a Missed payroll row; the linked one is picked out');
  ok(/if \(!QS\.has\('missed'\) \|\| DEMO\) return;/.test(appFn('openMissedLink')) && /if \(!\(S\.me && S\.me\.is_admin\)\)/.test(appFn('openMissedLink')) && /openMissedLink\(\);/.test(appFn('startApp')), '?missed opens it for admins, from the daily list');
  ok(/\.is\('cancelled_at', null\)/.test(appFn('fetchMissed')), 'the list loads every open one, whatever the dates on screen');
});

await acheck('Books link opens just the requested edit across pay periods and keeps the board dates', async () => {
  const id = 'abcdef01-2345-4678-9012-345678901234', day = '2026-08-10';
  const target = { id, work_date: day, day_id: 'old', times_status: 'conflict', breaks_status: 'none' };
  const other = { ...target, id: 'other', work_date: '2026-10-02', day_id: 'recent' };
  const code = ['linkedEditId', 'openEditLink', 'removeEditParam', 'editsAdminHtml', 'closeAdmin'].map(appFn).join('\n');
  async function run({ query = 'edit=' + id, admin = true, demo = false, cached, found = true, error } = {}) {
    const S = { me: { is_admin: admin }, from: '2026-10-01', to: '2026-10-15', edits: new Map([[other.id, other]]) };
    if (cached) S.edits.set(id, cached);
    const A = {}, reads = [], messages = [], panels = [], urls = [];
    const env = { S, A, C, h: C.h, DEMO: demo, URLSearchParams, QS: new URLSearchParams(query),
      location: { search: '?' + query + '&keep', pathname: '/timesheets.html', hash: '#top' },
      history: { replaceState: (_, __, url) => urls.push(url) }, toast: msg => messages.push(msg),
      $: () => ({ hidden: true }), document: { body: { classList: { remove() {} } } },
      sb: { from(table) { return { select(col) { return { eq(key, value) {
        reads.push([table, col, key, value]);
        return { maybeSingle: async () => ({ data: found ? { work_date: day } : null, error }) };
      } }; } }; } },
      covered: () => !!cached, editsOn: () => true, openAdmin: async section => panels.push(section),
      fetchDays: async (a, b) => { reads.push([a, b]); S.edits.set(id, target); },
      editAdminRow: (e, rep) => C.h`<tr>${e.id} ${C.editShownStatus(e, rep)}</tr>` };
    const app = vm.runInNewContext(code + '\n({openEditLink, editsAdminHtml, closeAdmin})', env);
    await app.openEditLink();
    return { app, S, A, reads, messages, panels, urls };
  }
  ok(/if \(QS\.has\('edit'\)\) openEditLink\(\);\s*else openMissedLink\(\);/.test(appFn('startApp')), 'opens after sign-in');
  ok(appFn('safariHint').includes("'?edit=' + edit"), 'keep the link on the Safari sign-in fallback');
  const r = await run({ query: 'edit=' + id.toUpperCase() });
  eq(r.reads, [['ts_edits', 'work_date', 'id', id], [day, day]]);
  eq([r.panels, r.A.ePick, r.A.eFilter, r.S.from, r.S.to, r.urls], [['edits'], id, 'linked', '2026-10-01', '2026-10-15', ['/timesheets.html?keep#top']]);
  const html = r.app.editsAdminHtml().html;
  ok(html.includes(id + ' attention') && !html.includes('other') && html.includes('data-f="all"'), 'only the linked change with a way back');
  r.app.closeAdmin();
  eq([r.A.ePick, r.A.eFilter], ['', 'all']);
  ok(r.app.editsAdminHtml().html.includes('other'), 'closing restores the normal date filter');
  const resolved = await run({ cached: { ...target, times_status: 'applied' } });
  eq(resolved.reads, []);
  ok(resolved.app.editsAdminHtml().html.includes(id + ' applied'), 'an old email shows current status');
  for (const opts of [{ admin: false }, { demo: true }, { query: 'edit=bad' }, { query: 'edit=' + id + '&edit=' + id }]) {
    const blocked = await run(opts);
    eq([blocked.reads, blocked.panels], [[], []]);
  }
  for (const opts of [{ found: false }, { error: 'offline' }]) {
    const missing = await run(opts);
    eq([missing.panels, missing.messages.length, missing.urls], [[], 1, []], 'no substitute edit, reload can retry');
  }
});

// ---------------------------------------------------------------------------------------------
// 18. notes in Gusto (Gianni 2026-10-29: "can we add the feature to add gusto notes and see gusto notes?"): Gusto's notes
//     per shift (ts_days.shifts[i].notes from the timesheet sync; the day's one ts_days.note before that), notes added
//     here (ts_edits action 'note', supabase/ts-edit-notes.sql), and how a note stays out of everything about hours.
//     Made-up days and people only.
// ---------------------------------------------------------------------------------------------
// 8:30 AM Pacific, the day after the made-up day (was 9 AM; Gianni 2026-11-07: hourly, so 9 AM is now a run, and a change
// made at 8 AM, as ED's, goes at that 9 AM run)
const NOW_N = '2026-10-07T15:30:00Z';
const GN = (text, author, o) => Object.assign({ text, author, at: null, app: false, by: null, kind: 'other', src: 'csv' }, o || {});
const AN = (kind, by, text, o) => GN(text, 'Claude Claude', Object.assign({ app: true, by, kind }, o || {}));
const NTE = o => ED(Object.assign({ id: 'n1', action: 'note', after: null, note: 'Last day, 8 hours as agreed', breaks_status: 'pending' }, o));
const withNotes = (s, notes) => Object.assign({}, s, { notes });
const SQL_NOTES = (() => { try { return fs.readFileSync(path.join(ROOT, 'supabase', 'ts-edit-notes.sql'), 'utf8'); } catch { return ''; } })();
const PA = C.APP_EDIT_PREFIX;
// the lines the browser task writes (design part A), kept apart, run together, and around other people's words
const PARSE_SAMPLES = [PA + ' v@wizardtrees.com', PA + ' v@wizardtrees.com: forgot to clock out', 'Note from o@wizardtrees.com: Last day, 8 hours as agreed',
  [PA + ' v@wizardtrees.com: forgot', 'Note from o@wizardtrees.com: last day', PA + ' o@wizardtrees.com'].join('\n'),
  [PA + ' v@wizardtrees.com: forgot', 'Note from o@wizardtrees.com: last day', PA + ' o@wizardtrees.com'].join(' '),
  [PA + ' v@wizardtrees.com: forgot', 'Note from o@wizardtrees.com: last day'].join('\r\n\r\n'),
  'Imperial deleaf', 'Note from the doctor: rest at home', '', '   ', 'Picked up keys ' + PA + ' v@wizardtrees.com', PA + ' v@wizardtrees.com\nleft thru normal door',
  'Note from o@wizardtrees.com: line one\nline two', PA + ' a manager', PA + ' a manager: late bus', 'pop up at the store \nbreak for food at 4:30',
  PA + ' v@wizardtrees.com : a space before the colon'];
check('parseAppNote reads the lines the browser task writes, kept apart or run together, and anything else as one note', () => {
  const E1 = { kind: 'edit', by: 'v@wizardtrees.com', text: 'forgot' }, N1 = { kind: 'note', by: 'o@wizardtrees.com', text: 'last day' }, E2 = { kind: 'edit', by: 'o@wizardtrees.com', text: '' };
  const P = C.parseAppNote;
  eq(P(PARSE_SAMPLES[0]), [{ kind: 'edit', by: 'v@wizardtrees.com', text: '' }], 'a change with no reason');
  eq(P(PARSE_SAMPLES[1]), [{ kind: 'edit', by: 'v@wizardtrees.com', text: 'forgot to clock out' }], 'a change with its reason');
  eq(P(PARSE_SAMPLES[2]), [{ kind: 'note', by: 'o@wizardtrees.com', text: 'Last day, 8 hours as agreed' }], 'a note added here');
  for (const i of [3, 4]) eq(P(PARSE_SAMPLES[i]), [E1, N1, E2], i === 3 ? 'one line each' : 'lines run together with spaces');
  eq(P(PARSE_SAMPLES[5]), [E1, N1], "Gusto's blank line between them");
  eq(P('Imperial deleaf'), [{ kind: 'other', by: null, text: 'Imperial deleaf' }], "someone's own note");
  eq(P('Note from the doctor: rest at home'), [{ kind: 'other', by: null, text: 'Note from the doctor: rest at home' }], 'no email: not a line of ours');
  eq([P(''), P('   '), P(null)], [[], [], []], 'nothing');
  eq(P(PARSE_SAMPLES[10]), [{ kind: 'other', by: null, text: 'Picked up keys' }, { kind: 'edit', by: 'v@wizardtrees.com', text: '' }], 'words before a line of ours');
  eq(P(PARSE_SAMPLES[11]), [{ kind: 'edit', by: 'v@wizardtrees.com', text: '' }, { kind: 'other', by: null, text: 'left thru normal door' }], 'no ": " after the email: no reason');
  eq(P(PARSE_SAMPLES[12]), [{ kind: 'note', by: 'o@wizardtrees.com', text: 'line one line two' }], 'a note on two lines is one note');
  eq([P(PARSE_SAMPLES[13]), P(PARSE_SAMPLES[14])], [[{ kind: 'edit', by: null, text: '' }], [{ kind: 'edit', by: null, text: 'late bus' }]], '"a manager": a change made without an email');
  eq(P(PARSE_SAMPLES[16]), [{ kind: 'edit', by: 'v@wizardtrees.com', text: 'a space before the colon' }]);
  eq(C.APP_NOTE_PREFIX, 'Note from');
});
// its twins (~/gusto-sync/ca-ts-core.mjs, the timesheet sync, and ~/gusto-sync/ts-edit-plan.mjs, the browser task) must read
// every sample the same, on the Mac that has them (TS_GUSTO_SYNC_DIR checks another copy, a staging folder say: there both
// must be found, so a wrong folder fails instead of passing unchecked). Where the browser task has notes, its daily list's
// isMissed (ts-edit-mail.mjs) must also agree with isMissedEdit: a note never misses a payroll.
{
  const named = !!process.env.TS_GUSTO_SYNC_DIR, dir = process.env.TS_GUSTO_SYNC_DIR || path.join(os.homedir(), 'gusto-sync'), twins = [];
  const where = dir.replace(os.homedir(), '~'), load = async f => {
    const file = path.join(dir, f);
    try { return fs.existsSync(file) ? await import(pathToFileURL(file).href) : null; }
    catch (e) { console.log('          (' + f + ' did not load: ' + String((e && e.message) || e).split('\n')[0] + ')'); return null; }
  };
  for (const [who, f] of [['the timesheet sync', 'ca-ts-core.mjs'], ['the browser task', 'ts-edit-plan.mjs']]) {
    const m = await load(f); if (m && typeof m.parseAppNote === 'function') twins.push([who, m.parseAppNote]);
  }
  check('parseAppNote reads the same on the page as in the timesheet sync and the browser task (where ' + where + ' has them)', () => {
    if (named && twins.length < 2) throw new Error('TS_GUSTO_SYNC_DIR is ' + where + ', but ' + (twins.length ? 'only ' + twins[0][0] + ' has' : 'neither ca-ts-core.mjs nor ts-edit-plan.mjs has') + ' parseAppNote there');
    if (!twins.length) { console.log('          (skipped: no parseAppNote in ' + where + ' yet)'); return true; }
    for (const [who, f] of twins) for (const s of PARSE_SAMPLES) eq(f(s), C.parseAppNote(s), who + ' on ' + J(s));
  });
  const plan = twins.some(t => t[0] === 'the browser task') ? await load('ts-edit-plan.mjs') : null, mail = plan ? await load('ts-edit-mail.mjs') : null;
  check('Missed payroll reads the same on the page as in the daily list (where ' + where + ' has notes): never a note', () => {
    if (named && !(mail && typeof mail.isMissed === 'function')) throw new Error('TS_GUSTO_SYNC_DIR is ' + where + ', but ' + (plan ? 'its ts-edit-mail.mjs has no isMissed' : 'its browser task has no notes (no parseAppNote in ts-edit-plan.mjs)'));
    if (!mail || typeof mail.isMissed !== 'function') { console.log('          (skipped: no notes in ' + where + ' yet)'); return true; }
    eq(String(plan.MISSED_PAYROLL), String(C.MISSED_PAYROLL), 'MISSED_PAYROLL');
    const MISS = 'Payroll for Sat Oct 10 to Fri Oct 23 has already been processed in Gusto, so this change never reached Gusto', PAID = 'Gusto marks Mon Oct 19 as already paid (partly locked)';
    const samples = [ED({ times_status: 'conflict', times_error: MISS }), ED({ breaks_status: 'failed', breaks_error: PAID }), ED({ times_status: 'conflict', times_error: 'Gusto changed after this edit was made.' }),
      ED({ times_status: 'cancelled', times_error: MISS, cancelled_at: NOW_N, cancelled_by: 'm@wizardtrees.com' }), ED({ times_status: 'applied' }),
      NTE({ breaks_status: 'conflict', breaks_error: MISS }), NTE({ breaks_status: 'failed', breaks_error: PAID }), NTE({ breaks_status: 'failed', breaks_error: "Couldn't open this timesheet in Gusto." }), NTE()];
    for (const e of samples) eq(mail.isMissed(e), C.isMissedEdit(e), e.action + ' ' + e.times_status + '/' + e.breaks_status + ' ' + J(e.times_error || e.breaks_error));
    eq(samples.map(C.isMissedEdit), [true, true, false, false, false, false, false, false, false]);
  });
}
check("dayNotes: each shift's notes in shift order (a manager's line under their email), a change with no reason left out, the day's one note only when no shift has any", () => {
  const s2 = ES('s2', '16:00', '18:00');
  const r = edRow([withNotes(ED_S1, [GN('Just walked in', 'Test Person'), AN('edit', 'v@wizardtrees.com', ''), AN('edit', 'v@wizardtrees.com', 'forgot to clock out', { at: '2026-10-06T23:00:00Z', src: 'gusto' })]),
    withNotes(s2, [GN('Pop-up at the store', 'Test Lead', { at: '2026-10-06T23:10:00Z', src: 'gusto' }), AN('note', 'o@wizardtrees.com', 'Second stop ran long')])], { note: 'the summary' });
  const ns = C.dayNotes(r, []);
  eq(ns.map(n => [n.shiftId, n.shiftNo, n.text, C.noteWho(n), n.status]), [['s1', 1, 'Just walked in', 'Test Person', 'gusto'], ['s1', 1, 'forgot to clock out', 'v@wizardtrees.com via this app', 'gusto'],
    ['s2', 2, 'Pop-up at the store', 'Test Lead', 'gusto'], ['s2', 2, 'Second stop ran long', 'o@wizardtrees.com via this app', 'gusto']], 'the summary is not shown again');
  eq(C.noteMeta(ns[1], C.TZ, true), 'v@wizardtrees.com via this app, Oct 6, 4:00 PM · Shift 7:00 AM - 3:30 PM');
  eq(C.noteMeta(ns[0], C.TZ, false), 'Test Person', 'the morning export has no times');
  eq([C.notesLabel(ns), C.notesLabel(ns.slice(0, 1)), C.notesLook(ns)], ['4 notes', '1 note', '']);
  eq(C.notesTip(ns.slice(0, 2), r, NOW_N), 'Just walked in\nTest Person · Shift 7:00 AM - 3:30 PM\n\nforgot to clock out\nv@wizardtrees.com via this app, Oct 6, 4:00 PM · Shift 7:00 AM - 3:30 PM', 'the bubble');
  eq(C.notesTip(C.dayNotes(edRow([withNotes(ED_S1, [GN('Just walked in', 'Test Person')])]), []), r, NOW_N).split('\n')[0], 'Just walked in');
  // before notes came per shift (and Slane and Imperial, which have no export): the day's one note
  eq(C.dayNotes(edRow([ED_S1], { note: 'Ran deliveries through lunch' }), []).map(n => [n.shiftId, n.text, C.noteWho(n), n.kind]), [[null, 'Ran deliveries through lunch', '', 'other']]);
  eq([C.dayNotes(edRow([ED_S1]), []), C.dayNotes(edRow([withNotes(ED_S1, [AN('edit', 'v@wizardtrees.com', '')])]), [])], [[], []], 'none, or only a change with no reason');
  // a stored note that came without its kind is read again (parseAppNote)
  const raw = edRow([withNotes(ED_S1, [{ text: PA + ' v@wizardtrees.com: late bus\nNote from o@wizardtrees.com: OK by me', author: 'Claude Claude', at: null, src: 'csv' }])]);
  eq(C.dayNotes(raw, []).map(n => [n.kind, n.by, n.text, n.app]), [['edit', 'v@wizardtrees.com', 'late bus', true], ['note', 'o@wizardtrees.com', 'OK by me', true]]);
  eq(C.dayNotes(null, []), [], 'no day');
});
check('dayNotes: a note added here reads Pending until its run (Late after it), Needs a look when Gusto did not take it, In Gusto until the sync brings Gusto\'s copy, then only that copy', () => {
  const r = edRow([ED_S1]);
  const pend = NTE();          // made Oct 7 8 AM Pacific: the 9 AM run takes it (was the noon run; Gianni 2026-11-07: hourly)
  let ns = C.dayNotes(r, [pend]);
  eq(ns.map(n => [n.shiftId, n.text, n.status, C.noteWho(n), n.edit.id]), [['s1', 'Last day, 8 hours as agreed', 'pending', 'm@wizardtrees.com via this app', 'n1']]);
  eq(C.notesLook(ns), 'pend');
  eq([C.noteStatusText(ns[0], NOW_N, C.TZ), C.noteStatusText(ns[0], '2026-10-07T16:10:00Z', C.TZ), C.noteStatusText(ns[0], '2026-10-07T16:30:00Z', C.TZ)],
    ['Goes to Gusto at 9 AM today.', 'Going to Gusto now.', 'Late, not in Gusto yet.']);
  eq(C.noteStatusText(ns[0], NOW_N, 'America/New_York'), 'Goes to Gusto at noon today.', "on the row's own clock");
  // while the worker holds notes in the region (the page's EDIT_PROVEN), a waiting note says so instead of a run time or Late
  C.setNoteHeld(e => e.id === 'n1');
  eq([C.noteStatusText(ns[0], NOW_N, C.TZ), C.noteStatusText(ns[0], '2026-10-07T19:30:00Z', C.TZ)], ['Waits for the first note run Gianni watches, then goes to Gusto.', 'Waits for the first note run Gianni watches, then goes to Gusto.']);
  eq(C.noteStatusText(C.dayNotes(r, [NTE({ breaks_status: 'failed', breaks_error: 'x.' })])[0], NOW_N, C.TZ), 'Not in Gusto: x.', 'a refused one still says why');
  eq(C.editPartLines(pend, C.TZ, '2026-10-07T19:30:00Z'), ['The note: waits for the first note run Gianni watches'], 'Changes to this day says the same');
  ok(C.noteIsHeld(pend) && !C.noteIsHeld(NTE({ breaks_status: 'applied' })) && !C.noteIsHeld(ED({ id: 'n1', times_status: 'pending' })), 'only a waiting note');
  C.setNoteHeld(null);
  eq(C.noteStatusText(ns[0], NOW_N, C.TZ), 'Goes to Gusto at 9 AM today.');
  eq(C.noteStatusText(C.dayNotes(r, [NTE({ breaks_status: 'applying', breaks_claimed_at: '2026-10-07T19:00:00Z' })])[0], '2026-10-07T19:05:00Z', C.TZ), 'Going to Gusto now.');
  eq(C.notesTip(ns, r, NOW_N), 'Last day, 8 hours as agreed\nm@wizardtrees.com via this app, Oct 7, 8:00 AM\nGoes to Gusto at 9 AM today.', 'the bubble says when it goes');
  const failed = NTE({ breaks_status: 'failed', breaks_error: "Couldn't open this timesheet in Gusto." });
  ns = C.dayNotes(r, [failed]);
  eq([ns[0].status, C.notesLook(ns), C.noteStatusText(ns[0], NOW_N, C.TZ)], ['attention', 'att', "Not in Gusto: Couldn't open this timesheet in Gusto."]);
  eq(C.notesLook(C.dayNotes(r, [failed, NTE({ id: 'n2' })])), 'att', 'Needs a look shows over Pending');
  const applied = NTE({ breaks_status: 'applied', breaks_applied_at: '2026-10-07T19:02:00Z' });
  eq(C.dayNotes(r, [applied]).map(n => [n.status, C.noteStatusText(n, NOW_N, C.TZ)]), [['applied', 'In Gusto. It shows here as Gusto has it after the next sync.']]);
  const copy = by => edRow([withNotes(ED_S1, [AN('note', by, ' Last day,  8 hours as agreed ', { at: '2026-10-07T19:02:00Z', src: 'gusto' })])]);
  eq(C.dayNotes(copy('M@wizardtrees.com'), [applied]).map(n => [n.status, n.text]), [['gusto', 'Last day,  8 hours as agreed']], "Gusto's copy only (case and spaces do not count)");
  eq(C.dayNotes(copy('M@wizardtrees.com'), [failed]).map(n => n.status), ['gusto'], 'a Needs a look Gusto has since: its copy only');
  eq(C.dayNotes(copy('M@wizardtrees.com'), [pend]).map(n => n.status), ['gusto', 'pending'], 'a waiting one stays (the browser task finds it there and adds nothing)');
  eq(C.dayNotes(copy('other@wizardtrees.com'), [applied]).map(n => n.status), ['gusto', 'applied'], "another manager's same words are not its copy");
  // words typed in Gusto as claude@ on the next line read as part of the line (parseAppNote): its start is still its copy
  eq(C.dayNotes(edRow([withNotes(ED_S1, [AN('note', 'm@wizardtrees.com', 'Last day, 8 hours as agreed Typed by hand', { src: 'gusto' })])]), [applied]).map(n => n.status), ['gusto'], 'its copy with words typed after it');
  eq(C.dayNotes(edRow([withNotes(ED_S1, [AN('note', 'm@wizardtrees.com', 'Last day, 8 hours', { src: 'gusto' })])]), [applied]).map(n => n.status), ['gusto', 'applied'], 'a shorter line is not its copy');
  // one Gusto did not take stays on screen next to an older, longer line of the same manager's (word for word only)
  const older = edRow([withNotes(ED_S1, [AN('note', 'm@wizardtrees.com', 'Left early to see the doctor', { src: 'gusto' })])]);
  const lf = NTE({ id: 'f1', note: 'Left early', breaks_status: 'failed', breaks_error: "Couldn't open this timesheet in Gusto." }), lc = NTE({ id: 'c1', note: 'Left early', breaks_status: 'conflict', breaks_error: 'x.' });
  const kept = C.dayNotes(older, [lf, lc]);
  eq([kept.map(n => n.status), C.notesLook(kept), C.notesLabel(kept)], [['gusto', 'attention', 'attention'], 'att', '3 notes']);
  eq(C.dayNotes(edRow([ED_S1], { note: 'Last day, 8 hours as agreed (m@wizardtrees.com)' }), [applied]).map(n => n.status), ['gusto'], "a day with only its one note: inside it");
  // there, only as the sync's summary ("<words> (<email>)") or the line the browser task wrote, never the same letters
  // somewhere in someone else's words (a short note like "OK")
  const ok1 = NTE({ note: 'OK', breaks_status: 'applied', breaks_applied_at: '2026-10-07T19:02:00Z' }), only = note => C.dayNotes(edRow([ED_S1], { note }), [ok1]).map(n => n.status);
  eq([only('OK from me'), only('Not OK (Test Lead)'), only('OK (other@wizardtrees.com)'), only('Note from other@wizardtrees.com: OK'), only('Note from m@wizardtrees.com: OK then')],
    [['gusto', 'applied'], ['gusto', 'applied'], ['gusto', 'applied'], ['gusto', 'applied'], ['gusto', 'applied']], 'not its copy');
  eq([only('OK (M@wizardtrees.com)'), only('Ran late (Test Lead) · OK (m@wizardtrees.com)'), only('Note from m@wizardtrees.com: OK'), only('Note from m@wizardtrees.com: OK - Claude Claude'),
    only("Took the van - Test Person Note from m@wizardtrees.com: OK - Claude Claude Note from v@wizardtrees.com: fine")], [['gusto'], ['gusto'], ['gusto'], ['gusto'], ['gusto']], 'its copy');
  // never shown: cancelled, cleared by the sync, another day's, an empty one
  eq(C.dayNotes(r, [NTE({ breaks_status: 'cancelled', cancelled_by: 'm@wizardtrees.com', cancelled_at: NOW_N }), NTE({ id: 'n3', breaks_status: 'cancelled', cancelled_by: 'gusto-sync', cancelled_at: NOW_N }),
    NTE({ id: 'n4', day_id: 'filifera:e9:2026-10-06' }), NTE({ id: 'n5', note: '  ' }), ED({ id: 'u1', times_status: 'pending', after: AFTER('07:30', '15:30'), note: 'a reason' })]), []);
  // a shift no longer on the day: last, with the shift it was for
  const s2 = ES('s2', '16:00', '18:00'), two = edRow([withNotes(ED_S1, [GN('Just walked in', 'Test Person')]), s2]);
  eq(C.dayNotes(two, [NTE({ id: 'g1', shift_id: 'gone', before: C.shiftSnap(ES('gone', '19:00', '20:00')) }), NTE({ id: 'n6', shift_id: 's2', before: C.shiftSnap(s2) })]).map(n => [n.key, n.shiftNo, C.spanLabel(n.shift, C.TZ)]),
    [['g:s1:0:0', 1, '7:00 AM - 3:30 PM'], ['e:n6', 2, '4:00 PM - 6:00 PM'], ['e:g1', null, '7:00 PM - 8:00 PM']]);
});
check('a note added here (action note): what ts_edit_submit stores, its refusals (the server\'s words), several on one shift, cancel and clear', () => {
  const s2 = ES('s2', '16:00', '18:00'), h1 = Object.assign(ES('h1', '00:00', '23:59'), { hours_only: true, worked_min: 60, span_min: 60 });
  const raw = edRow([ED_S1, s2, h1, ES('o1', '19:00', null)]);
  const ctx = (id, extra) => Object.assign({ email: 'm@wizardtrees.com', now: NOW_N, today: '2026-10-07', id }, extra || {});
  const res = C.submitEdit([], raw, { shift_id: 's1', action: 'note', after: { in: 'ignored' }, note: '  Last day, 8 hours as agreed  ' }, ctx('n1'));
  ok(res.ok, res.error);
  eq(Object.keys(res.edit).sort(), [...EDIT_COLS].sort(), 'a ts_edits row');
  eq([res.edit.action, res.edit.shift_id, res.edit.after, res.edit.note, res.edit.times_status, res.edit.breaks_status, res.edit.created_by, C.editStatus(res.edit)],
    ['note', 's1', null, 'Last day, 8 hours as agreed', 'none', 'pending', 'm@wizardtrees.com', 'pending']);
  eq(res.edit.before, C.shiftSnap(ED_S1), 'before = the shift as Gusto has it (the browser task sends its times back as they are)');
  const two = C.submitEdit(res.edits, raw, { shift_id: 's1', action: 'NOTE', note: 'And one more thing' }, ctx('n2'));
  ok(two.ok && two.edits.length === 2 && two.edits.every(e => e.breaks_status === 'pending' && !e.cancelled_at), 'several notes on one shift all wait');
  const no = (input, list, c) => C.submitEdit(list || [], raw, Object.assign({ action: 'note' }, input), c || ctx('x')).error || '';
  eq([no({ shift_id: 's1', note: '   ' }), no({ shift_id: 's1', note: 'x'.repeat(401) }), no({ note: 'hi' })],
    ['Write the note first.', 'A note can be at most 400 characters.', 'Say which shift the note is for.']);
  ok(C.submitEdit([], raw, { shift_id: 's1', action: 'note', note: 'x'.repeat(400) }, ctx('x')).ok, '400 characters is fine (a reason can still be 500)');
  ok(/not on this day any more/.test(no({ shift_id: 'gone', note: 'hi' })), 'a shift no longer on the day');
  ok(/hours entered in Gusto without clock times: add the note in Gusto/.test(no({ shift_id: 'h1', note: 'hi' })), 'hours entered');
  ok(/still clocked in: add the note once it has an end/.test(no({ shift_id: 'o1', note: 'hi' })), 'still clocked in (the note goes with its start and end)');
  ok(/pay periods/.test(no({ shift_id: 's1', note: 'hi' }, [], ctx('x', { today: '2026-11-20' }))) && /not happened yet/.test(no({ shift_id: 's1', note: 'hi' }, [], ctx('x', { today: '2026-10-05' }))), 'the window, like any change');
  const sending = ED({ id: 'a1', times_status: 'applying', times_claimed_at: NOW_N, after: AFTER('07:30', '15:30') });
  ok(/being sent to Gusto right now/.test(no({ shift_id: 's1', note: 'hi' }, [sending])), 'not while a run writes a change of the shift');
  ok(/being sent to Gusto right now/.test(C.submitEdit([Object.assign({}, res.edit, { breaks_status: 'applying' })], raw, { shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30') }, ctx('x')).error || ''), 'nor a change while a run writes a note');
  ok(C.submitEdit([sending], raw, { shift_id: 's2', action: 'note', note: 'hi' }, ctx('x')).ok, 'another shift is free');
  ok(C.submitEdit([ED({ id: 'w1', times_status: 'pending', after: AFTER('07:30', '15:30') })], raw, { shift_id: 's1', action: 'note', note: 'hi', expect: [] }, ctx('x')).ok, "a note's p_expect is never checked");
  // cancel and clear, like any change; then it shows nowhere
  const cx = C.cancelEdit(res.edits, 'n1', { email: 'm@wizardtrees.com', now: NOW_N });
  ok(cx.ok && cx.edit.breaks_status === 'cancelled' && cx.edit.times_status === 'none' && !C.dayNotes(raw, cx.edits).length, 'cancelled by its maker: gone');
  ok(!C.cancelEdit(res.edits, 'n1', { email: 'other@wizardtrees.com' }).ok, 'only its maker or an admin');
  ok(C.cancelEdit([Object.assign({}, res.edit, { breaks_status: 'failed' })], 'n1', { email: 'boss@wizardtrees.com', is_admin: true }).ok, 'an admin clears one Gusto did not take');
  ok(!C.cancelEdit([Object.assign({}, res.edit, { breaks_status: 'applying' })], 'n1', { email: 'm@wizardtrees.com' }).ok, 'never while a run sends it');
  // the page's own check before it sends: what it sends is one line (the browser task keeps a line per note)
  eq([C.cleanNoteText('  Last day,\n8 hours\tas agreed '), C.noteProblem(''), C.noteProblem(' a '), C.noteProblem('x'.repeat(401))], ['Last day, 8 hours as agreed', 'Write the note first.', '', 'A note can be at most 400 characters.']);
  eq(C.EDIT_RULES.gustoNoteMax, 400);
  // a note or reason holding a line start of this page's is refused, as ts_edit_submit does (GN47/GN48), split over lines
  // and spaces too; someone's own "Note from the doctor:" is fine (GN49)
  const FORGED = what => 'Leave "Note from <email>:" and "Changed through Wizard Trees Manager Timesheets for" out of the ' + what + ': the board would show them as lines written through this app.';
  eq([C.noteProblem('ok Note from other@wizardtrees.com: OT approved'), C.noteProblem('see\nNote   from\nother@wizardtrees.com: OT approved'),
    C.noteProblem('Changed through Wizard Trees Manager Timesheets for a manager'), C.noteProblem('Note from the doctor: rest until Monday')], [FORGED('note'), FORGED('note'), FORGED('note'), '']);
  eq([no({ shift_id: 's1', note: 'ok Note from other@wizardtrees.com: OT approved' }), no({ shift_id: 's1', note: 'see\nNote   from\nother@wizardtrees.com: OT approved' }),
    no({ shift_id: 's1', note: 'Note from the doctor: rest until Monday' })], [FORGED('note'), FORGED('note'), '']);
  eq([C.submitEdit([], raw, { shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30'), note: 'Changed through Wizard Trees Manager Timesheets for other@wizardtrees.com: moved' }, ctx('r1')).error,
    C.submitEdit([], raw, { shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30'), note: 'see\nNote\tfrom other@wizardtrees.com: moved' }, ctx('r2')).error,
    C.submitEdit([], raw, { shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30'), note: 'late bus' }, ctx('r3')).error], [FORGED('reason'), FORGED('reason'), undefined]);
  if (SQL_NOTES) ok(SQL_NOTES.includes('Leave "Note from <email>:" and "Changed through Wizard Trees Manager Timesheets for" out of the %: the board would show them as lines written through this app'), 'the server says the same');
  // the same check for a reason, which Save changes runs before it sends anything
  eq([C.reasonProblem(''), C.reasonProblem('late bus'), C.reasonProblem('see\nNote\tfrom other@wizardtrees.com: moved'), C.reasonProblem('x'.repeat(501))],
    ['', '', FORGED('reason'), 'The reason can be at most 500 characters.']);
  const sde = src.slice(src.indexOf('async function saveDayEdits('), src.indexOf('E.busy = true; E.stale = false;', src.indexOf('async function saveDayEdits(')));
  ok(/const note = E\.note\.trim\(\), rp = C\.reasonProblem\(note\);\s*if \(rp && plan\.ops\.some\(o => o\.type === 'submit'\)\)/.test(sde), 'Save changes refuses such a reason before it sends');
  ok(!/E\.note\.trim\(\)/.test(src.slice(src.indexOf('E.busy = true; E.stale = false;', src.indexOf('async function saveDayEdits(')), src.indexOf('async function', src.indexOf('E.busy = true; E.stale = false;', src.indexOf('async function saveDayEdits('))))), 'and sends the reason it checked, not one typed during the refresh');
  // the change's own words and the reason, cut to 500 without splitting an emoji
  const cu = C.cutUnits('End it at 11:59 PM: ' + '\u{1F600}'.repeat(240), C.EDIT_RULES.noteMax);
  ok(cu.length <= 500 && !/[\uD800-\uDBFF]$/.test(cu) && C.cutUnits('abc', 5) === 'abc', 'cutUnits');
  // a closed pay period: the note words, from the page's own check and from the server's refusal alike
  ok((src.match(/\bNOTE_CLOSED\b/g) || []).length === 3 && /periodClosed\(raw\) \? NOTE_CLOSED/.test(src) && /\? NOTE_CLOSED\n/.test(src), 'NOTE_CLOSED in edSaveNote and runEditOp');
  if (SQL_NOTES) {
    for (const m of ['Write the note first', 'A note can be at most 400 characters', 'Say which shift the note is for', 'add the note in Gusto', 'add the note once it has an end', 'The action must be update, add, delete or note'])
      ok(SQL_NOTES.includes(m), 'supabase/ts-edit-notes.sql does not say ' + J(m));
    ok(/length\(v_note\) > 400/.test(SQL_NOTES) && /v_action <> 'note' and e\.action <> 'note'/.test(SQL_NOTES), 'the same 400, and a note neither replaces nor is replaced');
    ok(SQL_NOTES.includes('The action must be update, add or delete'), 'what the server says before the file is applied (the page reads it as not switched on yet)');
  }
});
check('a note never touches the hours: no Pending pill, nothing replaced either way, never in p_expect or the day\'s stamp, never Replaced', () => {
  const raw = edRow([ED_S1]), BR = [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']];
  const ctx = (id, at) => ({ email: 'm@wizardtrees.com', now: at, today: '2026-10-07', id });
  const t1 = C.submitEdit([], raw, { shift_id: 's1', action: 'update', after: AFTER('07:30', '15:30', BR), note: 'late bus' }, ctx('t1', '2026-10-07T15:00:00Z'));
  const n1 = C.submitEdit(t1.edits, raw, { shift_id: 's1', action: 'note', note: 'Bus was late' }, ctx('n1', '2026-10-07T15:10:00Z'));
  const t1a = n1.edits.find(e => e.id === 't1');
  ok(n1.ok && t1a.times_status === 'pending' && !t1a.cancelled_at, 'a note leaves a waiting change alone');
  const t2 = C.submitEdit(n1.edits, raw, { shift_id: 's1', action: 'update', after: AFTER('07:45', '15:30', BR), expect: ['t1'] }, ctx('t2', '2026-10-07T15:20:00Z'));
  ok(t2.ok, 'the waiting note is not "someone changed this shift": ' + t2.error);
  eq([t2.edits.find(e => e.id === 't1').cancelled_by, t2.edits.find(e => e.id === 'n1').breaks_status, t2.edits.find(e => e.id === 'n1').cancelled_at], ['superseded', 'pending', null], 'a later change replaces the change, never the note');
  ok(/Nothing changed/.test(C.submitEdit([n1.edit], raw, { shift_id: 's1', action: 'update', after: C.shiftSnap(ED_S1) }, ctx('x', NOW_N)).error || ''), 'a waiting note is no change to go back from');
  eq(C.supersede([n1.edit], raw.id, 's1', NOW_N), [n1.edit]);
  // the board, its pills and the CSV
  ok(C.overlayDay(raw, [n1.edit]) === raw, 'only a note: the row as Gusto has it, no pill');
  eq(OV(raw, [t1.edit, n1.edit]).edit.pending.map(e => e.id), ['t1'], 'beside a change: only the change is Pending');
  eq(C.buildCsv([C.overlayDay(raw, [n1.edit])], { edits: true }), C.buildCsv([raw], { edits: true }), 'the CSV is as before');
  // Replaced: a note never makes an older change Replaced, and is never Replaced itself
  eq([...C.replacedEdits([ED({ id: 'c1', times_status: 'conflict', created_at: '2026-10-07T10:00:00Z' }), NTE({ id: 'n9', created_at: '2026-10-07T11:00:00Z' })])], [], 'a later note replaces nothing');
  eq([...C.replacedEdits(t2.edits)], [], 'and the note stays its own');
  eq(C.replacedBy(t2.edits.find(e => e.id === 't1'), t2.edits).id, 't2', 'replaced by the change, not the note');
  // the editor: the note is no waiting change of the shift; while a run writes it, the shift waits (the server refuses then)
  const en = C.editorEntries(raw, OV(raw, [n1.edit]), [n1.edit], { email: 'm@wizardtrees.com' });
  eq([en[0].pendingIds, en[0].readonly], [[], undefined]);
  eq(C.editorEntries(raw, raw, [Object.assign({}, n1.edit, { breaks_status: 'applying' })], { email: 'm@wizardtrees.com' })[0].readonly, 'applying');
  // Save's stamp: a note added meanwhile (here or in Gusto) changes no time, so it never stops Save
  eq(C.dayStamp(raw, [n1.edit]), C.dayStamp(raw, []));
  eq(C.dayStamp(edRow([withNotes(ED_S1, [GN('Just walked in', 'Test Person')])]), []), C.dayStamp(raw, []));
  // Gusto's notes stay on a shift while a change of its times waits
  const moved = OV(edRow([withNotes(ED_S1, [GN('Just walked in', 'Test Person')])]), [ED({ times_status: 'pending', after: AFTER('07:30', '15:30', BR) })]);
  eq([moved.shifts[0].in, C.dayNotes(moved, []).map(n => n.text)], [EP('07:30'), ['Just walked in']]);
  ok(!('notes' in C.editedShift(ED_S1, AFTER('07:30', '15:30'), C.TZ)), 'no notes key on a shift without notes');
  // in words: Changes made here, the editor's history and Admin > Edits
  eq(C.describeEdit(n1.edit, C.TZ), ['Note: "Bus was late"', 'Shift 7:00 AM - 3:30 PM']);
  eq(C.editPartLines(n1.edit, C.TZ, NOW_N), ['The note: going to Gusto at 9 AM today']);
  eq(C.editPartLines(Object.assign({}, n1.edit, { breaks_status: 'failed', breaks_error: 'Gusto said no.' }), C.TZ, NOW_N), ['The note: Gusto said no.']);
  eq([C.editReason(n1.edit), C.editReason(t1.edit), C.editReason(null)], ['', 'late bus', '']);
  const tip = C.editTip(n1.edit, C.TZ, NOW_N);
  ok(/Note: "Bus was late"/.test(tip) && !/Reason:/.test(tip), 'no Reason line repeating the note');
  ok(C.isNoteEdit(n1.edit) && !C.isNoteEdit(t1.edit) && !C.isNoteEdit(null));
});
check("a note Gusto refused because its payroll was processed (or its day locked) reads Needs a look, never Missed payroll, as in the daily list, and is cleared, not marked done", () => {
  const MISS = 'Payroll for Sat Oct 10 to Fri Oct 23 has already been processed in Gusto, so this change never reached Gusto: add the hours to the next payroll or fix them in Gusto, then mark it done';
  const nt = NTE({ breaks_status: 'conflict', breaks_error: MISS }), hrs = ED({ id: 'u1', breaks_status: 'conflict', breaks_error: MISS, after: AFTER('07:30', '15:30') });
  eq([C.isMissedEdit(nt), C.isMissedEdit(NTE({ breaks_status: 'failed', breaks_error: 'Gusto marks Mon Oct 19 as already paid (partly locked)' })), C.isMissedEdit(hrs)], [false, false, true]);
  eq([C.editStatus(nt), C.editTip(nt, C.TZ, NOW_N).split('\n')[0]], ['attention', 'Needs a look: Gusto did not take all of this change.']);
  // the page's own pill and Admin > Edits > Missed payroll filter, run as written
  const app = block('ts-app'), rep = C.replacedEdits([nt, hrs]);
  const pillOf = new Function('C', 'return ' + app.match(/const pillOf = ([^\n]+);\n/)[1])(C);
  const missed = new Function('C', 'rep', 'return ' + appFn('editsAdminHtml').match(/missed: (e => [^\n]+) \};/)[1])(C, rep);
  eq([pillOf(nt, C.editShownStatus(nt, rep)), pillOf(hrs, C.editShownStatus(hrs, rep))], ['attention', 'missed']);
  eq([nt, hrs].filter(missed).map(e => e.id), ['u1'], 'only the change of hours is on Missed payroll');
  ok(/done = clear && C\.isMissedEdit\(e\)/.test(appFn('editAdminRow')) && /done = C\.isMissedEdit\(S\.edits\.get\(id\)\)/.test(appFn('adminCancelEdit')), 'so Admin > Edits offers Clear on the note, not Done');
  eq(C.dayNotes(edRow([ED_S1]), [nt]).map(n => [n.status, C.notesLook([n]), C.noteStatusText(n, NOW_N, C.TZ).slice(0, 14)]), [['attention', 'att', 'Not in Gusto: ']], 'the note itself reads Not in Gusto');
  ok(/A note never goes on this list: one Gusto did not take reads Needs a look\./.test(appFn('editsAdminHtml')), 'the Missed payroll help says so');
});
check('noteShifts: a note can go on a Gusto shift with a clock-in and a clock-out, never hours entered, still open, split at midnight or waiting to be deleted', () => {
  const s2 = ES('s2', '16:00', '18:00'), h1 = Object.assign(ES('h1', '00:00', '23:59'), { hours_only: true });
  const raw = edRow([ED_S1, s2, h1, ES('o1', '19:00', null)]);
  eq(C.noteShifts(raw, {}).map(s => s.id), ['s1', 's2']);
  const del = st => ED({ id: 'd1', shift_id: 's2', action: 'delete', after: null, breaks_status: st, cancelled_at: st === 'cancelled' ? NOW_N : null });
  eq([C.noteShifts(raw, { edits: [del('pending')] }), C.noteShifts(raw, { edits: [del('applied')] }), C.noteShifts(raw, { edits: [del('cancelled')] })].map(l => l.map(s => s.id)),
    [['s1'], ['s1'], ['s1', 's2']], 'a delete waiting or just done; a cancelled one');
  // Gusto split it at midnight: 11:59:59 PM, and the same id goes on at 12:00 AM the next day
  const cut = { id: 'c9', in: EP('17:00'), out: '2026-10-06T23:59:59-07:00', span_min: 420, worked_min: 420, hours_only: false, breaks: [] };
  eq(C.noteShifts(edRow([cut]), { neighbors: [{ id: 'c9', in: '2026-10-07T00:00:00-07:00', out: '2026-10-07T02:00:00-07:00', date: '2026-10-07' }] }), [], 'split at midnight');
  eq(C.noteShifts(edRow([cut]), {}).map(s => s.id), ['c9'], 'without the next day: an ordinary shift');
  eq(C.noteShifts(null, {}), []);
});
check('demo: shifts carry notes as the sync writes them, with a note waiting, one Gusto did not take, one in Gusto, and one Gusto already shows', () => {
  const noted = demo.rows.filter(r => r.shifts.some(s => (s.notes || []).length));
  ok(noted.some(r => r.shifts.filter(s => (s.notes || []).length).length >= 2), 'notes on two shifts of one day');
  const all = noted.flatMap(r => r.shifts.flatMap(s => s.notes || []));
  ok(all.some(n => n.app && n.kind === 'note') && all.some(n => n.app && n.kind === 'edit' && n.text) && all.some(n => n.app && n.kind === 'edit' && !n.text) && all.some(n => !n.app), 'a manager\'s note, a reason, a change with no reason, someone\'s own');
  ok(all.some(n => n.src === 'csv') && all.some(n => n.src === 'gusto'), 'from the morning export and from Gusto');
  for (const r of noted) {
    eq(r.note, r.shifts.flatMap(s => s.notes || []).filter(n => n.text).map(n => n.text + ' (' + (n.app ? n.by : n.author) + ')').join(' · ') || null, r.id + ': the sync\'s summary');
    const ns = C.dayNotes(C.normRow(r), []);
    ok(ns.length && ns.every(n => n.text && n.shiftId), r.id + ': every note on its shift, none empty');
  }
  ok(demo.rows.some(r => r.note && !r.shifts.some(s => (s.notes || []).length)), 'and days with only their one note, as before');
  const notes = demo.edits.filter(C.isNoteEdit), st = notes.map(C.editStatus);
  ok(st.includes('pending') && st.includes('attention') && st.includes('applied'), 'waiting, not taken, in Gusto: ' + J(st));
  ok(notes.some(e => e.region === 'NY' && e.breaks_status === 'failed'), 'a New York one Gusto did not take');
  ok(notes.every(e => e.before && e.after === null && e.times_status === 'none' && e.note && e.note.length <= C.EDIT_RULES.gustoNoteMax), 'shaped like ts_edit_submit stores them');
  ok(notes.every(e => !C.editLate(e, NOW)), 'none late (the demo keeps one late change)');
  let copies = 0;
  for (const e of notes) {
    const ns = C.dayNotes(C.normRow(demo.rows.find(x => x.id === e.day_id)), demo.edits);
    const mine = ns.find(n => n.edit && n.edit.id === e.id), copy = ns.some(n => n.status === 'gusto' && n.app && n.by === e.created_by && n.text === e.note);
    if (copy) copies++;
    ok(copy ? !mine : !!mine && mine.status === C.editStatus(e), e.id + (copy ? ": only Gusto's copy" : ': shows as ' + C.editStatus(e)));
  }
  ok(copies === 1, 'one shows only as Gusto has it');
  for (let i = 0; i < 7; i++) {
    const d = D.build(Date.parse(NOW) + i * 86400000 + 5 * 3600000);
    ok(d.edits.filter(C.isNoteEdit).length >= 4 && d.rows.filter(r => r.shifts.some(s => (s.notes || []).length)).length >= 2, d.today + ': notes in the demo');
  }
});
check('page: the note mark ("1 note", "2 notes") and its bubble on desktop rows, a tag on phone cards and day lines, the notes written out when a card opens', () => {
  const app = block('ts-app'), nm = appFn('noteMark');
  ok(/function rowNotes\(r\) \{ return r \? C\.dayNotes\(r, editsFor\(r\.id\)\) : \[\]; \}/.test(app), "every note of the day: Gusto's and the ones added here");
  ok(/const tip = C\.notesTip\(ns, r, Date\.now\(\)\);/.test(nm) && /<span class="notemark\$\{noteCls\(ns\)\}" title="\$\{tip\}"/.test(nm) && /tabindex="0">\$\{C\.notesLabel\(ns\)\}<\/span>/.test(nm), 'the mark, its bubble and its words');
  ok(/\$\{noteMark\(r\)\}/.test(appFn('dayRowOf')) && /\$\{noteMark\(r\)\}/.test(appFn('empRow')), 'By Day after the name, By Employee after the date');
  ok(/nt = noteTag\(r\)/.test(appFn('breaksLine')) && /flagPills\(r, 'dl-flags', noteTag\(r\)\)/.test(appFn('dayLine')) && /\$\{extra \|\| ''\}/.test(appFn('flagPills')), 'a tag on a By Day card and on a By Employee day line');
  const nl = appFn('notesList');
  ok(/<span class="pd-k">Notes in Gusto<\/span><ul class="pd-list">/.test(nl) && /C\.noteMeta\(n, tz, multi\)/.test(nl) && /statusPill\(n\.status\)/.test(nl) && /C\.noteStatusText\(n, now, tz\)/.test(nl), 'the card: each note, who and when, and where one added here stands');
  ok(/canNoteRow\(r\) \? h`<button type="button" class="btn" data-act="note-day" data-k="\$\{r\.id\}">Add a note<\/button>`/.test(appFn('detailBody')) && /case 'note-day': openEditor\(d\.k, el, \{ note: true \}\); break;/.test(app), 'phones: Add a note next to Edit times or breaks');
  ok(/function canNoteRow\(r\) \{[^\n]*canEditRow\(raw\) && mayNote\(raw\) && noteTargets\(raw\)\.length > 0; \}/.test(app) && /C\.noteShifts\(raw, \{ neighbors: rawNeighbors\(raw\), edits: editsFor\(raw\.id\) \}\)/.test(app), 'whoever may change the day, once notes are proven there, on a shift that can take one');
  ok(/\.notemark\.pend,\.tagm\.pend\{border-color:rgba\(56,189,248,\.55\);color:var\(--ot-text\)/.test(src) && /\.notemark\.att,\.tagm\.att\{border-color:rgba\(240,173,78,\.62\);color:var\(--unpaid-text\)/.test(src), 'waiting looks like Pending, not taken like Needs a look');
  const leg = markup.match(/<div class="legend">[\s\S]*?\n {14}<\/div>/)[0];
  ok(/<span class="notemark">1 note<\/span>/.test(leg) && /<span class="notemark pend">1 note<\/span>/.test(leg), 'the Key shows both looks');
  ok(/const TIP_SEL = '\.infomark, abbr\.est, \.notemark, \.flag';/.test(app), 'the mark opens the bubble on a click or tap');
});
check('page: the editor lists the day\'s notes by shift and adds one with its own Save note, never touching typed times', () => {
  const app = block('ts-app'), eb = appFn('editorBody'), en = appFn('editorNotes'), nb = appFn('noteBox'), sn = appFn('edSaveNote');
  ok(/\$\{editorNotes\(raw, tz\)\}/.test(eb) && eb.indexOf('editorNotes(raw, tz)') < eb.indexOf('editorHistory(raw, tz)'), 'Notes in Gusto above the changes to the day');
  ok(/<span class="ed-k">Notes in Gusto<\/span>/.test(en) && /C\.dayNotes\(raw, editsFor\(raw\.id\)\)/.test(en) && /'Shift ' \+ C\.spanLabel\(g\.shift, tz\)/.test(en) && /statusPill\(n\.status\)/.test(en), 'grouped by shift on a day with more than one');
  ok(/data-act="ed-note-open"/.test(nb) && />\+ Add a note</.test(nb) && /class="linkbtn ed-nadd"/.test(nb), '+ Add a note');
  ok(/targets\.length > 1 \|\| \(targets\.length && !picked\) \? h`<label class="ed-f"><span>Shift<\/span><input type="text" class="pick" id="edNoteShift" list="edNoteShiftList" data-pick="note"/.test(nb), 'a shift picker (a typable box) only when more than one shift can take a note (or the one picked left the list)');
  ok(/<textarea id="edNoteText" rows="3" maxlength="\$\{max\}"/.test(nb) && /max = C\.EDIT_RULES\.gustoNoteMax/.test(nb) && /id="edNoteCount">\$\{E\.noteText\.length \+ ' \/ ' \+ max\}</.test(nb), 'a box of 400 characters with a counter (Enter makes a new line there)');
  ok(/<button type="button" class="btn sm primary" data-act="ed-note-save"/.test(nb) && /<button type="button" class="btn sm" data-act="ed-note-cancel"/.test(nb), 'its own Save note and Cancel, type="button"');
  ok(nb.includes('Notes are visible to the employee in Gusto.'), 'the hint');
  ok(/runEditOp\(raw, \{ type: 'submit', key: 'note', shift_id: String\(s\.id\), action: 'note', after: null,/.test(sn) && /C\.noteProblem\(text\)/.test(sn) && /C\.cleanNoteText\(E\.noteText\)/.test(sn), 'Save note: the same RPC path as a change');
  ok(!/closeEditor\(|openEditor\(/.test(sn) && /resetNoteBox\(\); if \(E\.err === NOTE_FIRST\) E\.err = '';\n\s+render\(\); renderEditor\(\);/.test(sn) && /if \(!res\.error && !DEMO\) await fetchEdits\(raw\.work_date, raw\.work_date\);/.test(sn), 'then the same form again (typed times stay), with the day\'s changes read again');
  ok(/if \(E\.noteOpen && E\.noteText\.trim\(\)\) \{ E\.err = NOTE_FIRST;/.test(appFn('saveDayEdits')) && block('ts-app').includes("const NOTE_FIRST = 'Save the note first (Save note, under Notes in Gusto), or cancel it.';"), 'Save changes neither sends nor drops a typed note');
  ok(/if \(E\.err === NOTE_FIRST\) E\.err = '';/.test(appFn('edNoteClose')), 'and says so only until the note is saved or cancelled');
  ok(/\(E\.noteOpen && E\.noteText\.trim\(\) !== ''\)/.test(appFn('editorDirty')) && /if \(E\.busy \|\| E\.noteBusy \|\| E\.tapBusy\) return;/.test(appFn('requestCloseEditor')), 'a typed note counts when closing; never closes mid-save');
  ok(/if \(t\.id === 'edNoteText'\) \{ E\.noteText = t\.value;/.test(appFn('onEditorInput')) && /cur: E\.noteShift, set: v => \{ E\.noteShift = v; \}/.test(appFn('pickerOf')) && /if \(!changed \|\| t\.dataset\.pick === 'note' \|\| t\.dataset\.pick === 'who'\) return;/.test(appFn('onEditorInput')), 'typing keeps the box in step without a re-render');
  for (const a of ['ed-note-open', 'ed-note-cancel', 'ed-note-save']) ok(new RegExp("case '" + a + "': ").test(app), a + ' is wired');
  ok(/resetNoteBox\(\)/.test(appFn('openEditor')) && /resetNoteBox\(\)/.test(appFn('closeEditor')), 'a fresh box for every day');
  ok(/if \(opts && opts\.note && canNoteRow\(raw\)\) \{ E\.noteOpen = true;/.test(appFn('openEditor')) && /if \(E\.noteOpen\) \{ noteFocus\(\); return; \}/.test(appFn('openEditor')), "a phone's Add a note opens the box ready to type (only where the day's Add a note is offered)");
  const phone = src.match(new RegExp(PHONE_CSS.replace(/[()]/g, '\\$&') + '\\{([\\s\\S]*?)\\n  \\}\\n'))[1];
  ok(/#editPanel textarea\{font-size:16px\}/.test(phone), '16px on a phone (an iPhone zooms into smaller)');
});
// The page's own note functions, run as written with stand-ins: who is signed in, the editor's state, and the shifts that can
// take a note (C.noteShifts on the day as given). proven: EDIT_PROVEN as it will be after a supervised run.
function notePage(me, E, proven) {
  const app = block('ts-app'), pick = re => { const m = app.match(re); if (!m) throw new Error('not in ts-app: ' + re); return m[0]; };
  const code = [proven ? 'const EDIT_PROVEN = ' + J(proven) + ';' : pick(/const EDIT_PROVEN = \{[\s\S]*?\};/), pick(/const rowRegion = [^\n]*\n/),
    appFn('mayEdit'), appFn('mayNote'), pick(/const NOTE_NO_SHIFT = [^\n]*\n/), appFn('noteBox'), 'return { EDIT_PROVEN, mayEdit, mayNote, noteBox };'].join('\n');
  return new Function('C', 'h', 'actor', 'noteTargets', 'E', code)(C, C.h, () => me, raw => C.noteShifts(raw, {}), E);
}
const NOTE_BOX = o => Object.assign({ noteOpen: false, noteText: '', noteShift: '', noteErr: '', noteBusy: false, busy: false }, o || {});
check('notes are a held kind: a manager gets Add a note only once a supervised run proved notes in the day\'s region (CA and NY apart); admins and full viewers now', () => {
  const mgr = { email: 'm@wizardtrees.com', is_admin: false, active: true, grants: [{ company: 'filifera', department: 'Trim' }] };
  const fv = { email: 'v@wizardtrees.com', is_admin: false, active: true, grants: [{ company: '*', department: '*' }] }, admin = { email: 'boss@wizardtrees.com', is_admin: true, active: true, grants: [] };
  const ca = edRow([ED_S1]), ny = edRow([ED_S1], { id: 'wtny:e1:2026-10-06', company: 'wtny', region: 'NY' });
  const P = notePage(mgr, NOTE_BOX());
  eq([P.EDIT_PROVEN.note, P.EDIT_PROVEN.nyNote], [false, false], 'neither proven yet');
  eq([P.mayNote(ca), P.mayNote(ny)], [false, false], 'a manager: no notes yet');
  eq([notePage(admin, NOTE_BOX()).mayNote(ca), notePage(admin, NOTE_BOX()).mayNote(ny), notePage(fv, NOTE_BOX()).mayNote(ca)], [true, true, true], 'admins and full viewers: now');
  eq(String(P.noteBox(ca, C.TZ)), '', 'the editor offers a manager no + Add a note');
  ok(/data-act="ed-note-open"[^>]*>\+ Add a note</.test(String(notePage(admin, NOTE_BOX()).noteBox(ca, C.TZ))), 'an admin gets + Add a note');
  const caOnly = Object.assign({}, P.EDIT_PROVEN, { note: true });
  eq([notePage(mgr, NOTE_BOX(), caOnly).mayNote(ca), notePage(mgr, NOTE_BOX(), caOnly).mayNote(ny), notePage(mgr, NOTE_BOX(), Object.assign({}, caOnly, { nyNote: true })).mayNote(ny)], [true, false, true],
    'once CA:note is proven, California days; New York days wait for NY:note');
  // every way in asks the same: the phone's Add a note (canNoteRow), the editor opening with the box ready, + Add a note, Save note
  const app = block('ts-app');
  ok(/function mayNote\(r\) \{ return mayEdit\('note'\) && \(rowRegion\(r\) !== 'NY' \|\| mayEdit\('nyNote'\)\); \}/.test(app), 'mayNote');
  ok(/canEditRow\(raw\) && mayNote\(raw\) && noteTargets\(raw\)\.length > 0/.test(appFn('canNoteRow')) && /opts\.note && canNoteRow\(raw\)/.test(appFn('openEditor')), 'the phone button and the box it opens');
  ok(/if \(!raw \|\| !mayNote\(raw\) \|\| !t\.length \|\| E\.busy\) return;/.test(appFn('edNoteOpen')) && /!mayNote\(raw\) \? 'A note cannot be added here yet: add it in Gusto\.'/.test(appFn('edSaveNote')), '+ Add a note and Save note');
});
check('the note box once open: stays (to copy the note, or cancel it) when no shift can take it any more, never moves a note to a shift nobody picked, and never focuses a box that is gone', () => {
  const admin = { email: 'boss@wizardtrees.com', is_admin: true, active: true, grants: [] };
  const s2 = ES('s2', '16:00', '18:00'), two = edRow([ED_S1, s2]), none = edRow([Object.assign(ES('h1', '00:00', '23:59'), { hours_only: true })]);
  // closed: + Add a note, or why there is none
  ok(/A note can go here only on a finished shift with clock times, not one split at midnight or waiting to be deleted\./.test(String(notePage(admin, NOTE_BOX()).noteBox(none, C.TZ))), 'why a day has no shift for a note');
  // open, and the shift that could take it is gone: the typed note stays, with Cancel; Save note is off
  const gone = String(notePage(admin, NOTE_BOX({ noteOpen: true, noteText: 'Last day', noteShift: 's1' })).noteBox(none, C.TZ));
  ok(/<textarea id="edNoteText"[^>]*>Last day<\/textarea>/.test(gone) && gone.includes("None of this day&#39;s shifts can take a note now. Copy it into Gusto, or cancel it.") && /data-act="ed-note-cancel">Cancel/.test(gone), 'the note and Cancel stay: ' + gone);
  ok(/data-act="ed-note-save" disabled>/.test(gone) && !/id="edNoteShift"/.test(gone), 'Save note is off, and there is no shift to pick');
  // open on a picked shift that left the list: "Pick the shift", never the first shift in its place (one shift left, too)
  const lost = n => String(notePage(admin, NOTE_BOX({ noteOpen: true, noteText: 'x', noteShift: 'gone' })).noteBox(n, C.TZ));
  for (const [r, opts] of [[two, 2], [edRow([s2]), 1]]) {
    const html = lost(r);
    ok(/<input type="text" class="pick" id="edNoteShift" list="edNoteShiftList" data-pick="note" value="" data-ph="Pick the shift" placeholder="Pick the shift"/.test(html) && (html.match(/<datalist id="edNoteShiftList">(.*?)<\/datalist>/)[1].match(/<option /g) || []).length === opts, opts + ' shift(s) left: ' + html);
  }
  ok(!/id="edNoteShift"/.test(String(notePage(admin, NOTE_BOX({ noteOpen: true, noteShift: 's2' })).noteBox(edRow([s2]), C.TZ))), 'one shift, the one picked: no picker');
  ok(/id="edNoteShift"[^>]* value="4:00 PM - 6:00 PM"/.test(String(notePage(admin, NOTE_BOX({ noteOpen: true, noteShift: 's2' })).noteBox(two, C.TZ))), 'two shifts: the one picked shows picked');
  // Save note sends only to the shift picked; with nothing picked, the day's one shift
  ok(/s = targets\.find\(x => String\(x\.id\) === E\.noteShift\) \|\| \(targets\.length === 1 && !E\.noteShift \? targets\[0\] : null\);/.test(appFn('edSaveNote')) &&
     /\(s \? '' : targets\.length \? 'Pick the shift the note is for\.' : NOTE_NO_SHIFT\)/.test(appFn('edSaveNote')), 'Save note');
  // the box's text field only when it is there (the editor may have closed or lost the box meanwhile)
  const app = block('ts-app');
  ok(/function noteFocus\(\) \{ const t = \$\('edNoteText'\); if \(t\) t\.focus\(\); \}/.test(app) && !/\$\('edNoteText'\)\.focus\(\)/.test(app), 'every focus of it goes through noteFocus');
  ok(/if \(E\.noteOpen && E\.noteText\.trim\(\)\) \{ E\.err = NOTE_FIRST; renderEditor\(\); noteFocus\(\); return; \}/.test(appFn('saveDayEdits')), 'Save changes points at the box it refuses for, which is on screen');
});
check('page: a note goes through ts_edit_submit (action note), says when the server cannot take one yet, replaces nothing, and reads Note: "..." with Cancel and Clear', () => {
  const ro = appFn('runEditOp');
  ok(/: op\.action === 'note' && \/action must be update, add or delete\/i\.test\(errText\(error\)\) \? 'Adding notes is not switched on yet\.'/.test(ro), 'before supabase/ts-edit-notes.sql is applied: not switched on yet');
  ok(/if \(op\.type === 'submit' && op\.shift_id != null && op\.action !== 'note'\) for \(const x of C\.supersede\(/.test(ro), 'a note replaces nothing here either');
  ok(/C\.submitEdit\(list, raw, \{ shift_id: op\.shift_id, action: op\.action, after: op\.after, note, expect: op\.expect \}/.test(ro), 'demo: the same rules, in memory');
  ok(/C\.editReason\(e\) \? h`<div class="faint">Reason: \$\{e\.note\}<\/div>`/.test(appFn('editorHistory')) && /C\.editReason\(e\) \? h`<span class="faint">Reason: \$\{e\.note\}<\/span>`/.test(appFn('editAdminRow')), 'no Reason line repeating a note');
  ok(/nt \? \(clear \? 'Clear this note' : 'Cancel this note'\)/.test(appFn('editorHistory')), 'Cancel or clear a note in the editor, like any change');
  const cc = appFn('edCancelChange');
  ok(/if \(!note && editorDirty\(\) && E\.confirm !== id\)/.test(cc) && /if \(note\) \{ toast\([^\n]*renderEditor\(\); return; \}/.test(cc), 'cancelling a note keeps what is typed');
  ok(/C\.describeEdit\(e, tz\)/.test(appFn('editAdminRow')) && /C\.describeEdit\(e, tz\)\.join\(' · '\)/.test(appFn('histList')), 'Admin > Edits and Changes made here read Note: "..."');
});

// ---------------------------------------------------------------------------------------------
// 19. Gusto jobs (Gianni 2026-10-30: "We also need a job selector in the timesheet app that will sync with google", that
//     is Gusto): each person's jobs (ts_people.jobs), each shift's (ts_days.shifts[i].job from the timesheet sync), the
//     Job pick in the editor, and a change of the job as ts_edits after.job riding the times part
//     (supabase/ts-edit-jobs.sql). Made-up jobs, ids and days only, and never a pay figure.
// ---------------------------------------------------------------------------------------------
const JB = (id, title, o) => Object.assign({ id, title, primary: false, start: null }, o || {});
const JOBS = [JB('j-trim', 'Trimmer', { primary: true }), JB('j-slane', 'Deleaf/Harvest - Slane'), JB('j-imp', 'Deleaf/Harvest - Imperial', { start: '2026-10-08' }), JB('j-blank', '')];
const PJ = C.personJobs({ jobs: JOBS });
const SJ = (id, title, src) => ({ id, title, src: src || 'csv' });
const onJob = (s, job) => Object.assign({}, s, { job });
const S1J = onJob(ED_S1, SJ('j-trim', 'Trimmer'));
const TO_SLANE = { id: 'j-slane', title: 'Deleaf/Harvest - Slane' };
const JCH = o => ED(Object.assign({ id: 'jc', before: C.shiftSnap(S1J), after: Object.assign(C.shiftSnap(S1J), { job: TO_SLANE }), times_status: 'pending' }, o));
const SQL_JOBS = (() => { try { return fs.readFileSync(path.join(ROOT, 'supabase', 'ts-edit-jobs.sql'), 'utf8'); } catch { return ''; } })();
check("a person's Gusto jobs (ts_people.jobs): primary first, then by title; only id, title, primary and start kept; null while not known", () => {
  eq(PJ.map(j => j.id), ['j-trim', 'j-blank', 'j-imp', 'j-slane'], 'primary first, then A-Z (a job with no title first)');
  eq(Object.keys(C.personJobs({ jobs: [Object.assign(JB('x', 'X'), { other: 1, more: [] })] })[0]).sort(), ['id', 'primary', 'start', 'title'], 'nothing else a job carries');
  eq([C.personJobs(null), C.personJobs({}), C.personJobs({ jobs: null }), C.personJobs({ jobs: 'x' })], [null, null, null, null], 'not known');
  eq(C.personJobs({ jobs: [null, { id: '' }, { id: 5 }, JB('ok', 'OK', { start: 'soon', primary: 'yes' })] }), [{ id: 'ok', title: 'OK', primary: false, start: null }], 'bad entries dropped, a bad start is none');
  eq(C.personJobs({ jobs: [] }), [], 'known: no jobs');
  eq([C.jobLabel(''), C.jobLabel('  '), C.jobLabel(null), C.jobLabel('Trimmer'), C.NO_JOB_TITLE], ['No job title', 'No job title', 'No job title', 'Trimmer', 'No job title']);
});
check("each shift's job on the board: shown when the person has more than one job or a shift is not on the day's job; No job title for a blank one (no difference from the day); nothing while not known", () => {
  const s2 = ES('s2', '16:00', '18:00');
  const same = edRow([S1J], { job_title: 'Trimmer' });
  ok(!C.shiftJobsShown(same, [PJ[0]]) && !C.shiftJobsShown(same, null), "one job, the day's: nothing more on the board");
  eq(C.shiftParts(same, [PJ[0]]).map(p => [p.job, p.edJob]), [[null, false]]);
  ok(C.shiftJobsShown(same, PJ), 'more than one job: each shift says its job');
  eq(C.shiftParts(same, PJ).map(p => p.job), ['Trimmer']);
  const two = edRow([S1J, onJob(s2, SJ('j-slane', 'Deleaf/Harvest - Slane'))], { job_title: 'Trimmer' });
  ok(C.shiftJobsShown(two, null), "a shift on another job than the day's (jobs not loaded): shown");
  eq(C.shiftParts(two, null).map(p => p.job), ['Trimmer', 'Deleaf/Harvest - Slane'], 'in shift order');
  const blank = edRow([onJob(ED_S1, SJ('j-blank', ''))], { job_title: 'Primary Position' });
  ok(!C.shiftJobsShown(blank, null), "a job with no title is no difference (Gusto's export names it on the day itself)");
  eq(C.shiftParts(blank, PJ).map(p => p.job), ['No job title'], 'and reads No job title where jobs show');
  const unknown = edRow([ED_S1, onJob(s2, SJ('j-slane', 'Deleaf/Harvest - Slane'))]);
  eq(C.shiftParts(unknown, PJ).map(p => p.job), [null, 'Deleaf/Harvest - Slane'], 'a shift whose job is not known yet: nothing on the board');
  eq(C.shiftParts(edRow([onJob(Object.assign(ES('h1', '00:00', '23:59'), { hours_only: true }), SJ('j-slane', 'Deleaf/Harvest - Slane'))]), PJ).map(p => [p.hoursOnly, p.job]), [[true, 'Deleaf/Harvest - Slane']], 'hours entered carry their job too');
  eq(C.shiftParts({ deleted_all: true, shifts: [] }, PJ), [{ deleted: true }]);
  eq(C.shiftsText(two), '7:00 AM - 3:30 PM, 4:00 PM - 6:00 PM', 'the plain times line is as before');
  // the page: desktop Job cell (one line per shift, level with its times), the line under the name and the date, phones
  const app = block('ts-app');
  ok(/function jobParts\(r\) \{ const jobs = jobsFor\(r\); return r && !r\.deleted_all && C\.shiftJobsShown\(r, jobs\) \? C\.shiftParts\(r, jobs\) : null; \}/.test(app), 'jobParts');
  const dr = appFn('dayRowOf');
  // (2026-10-30: with each shift's place on a line under its job, section 20)
  ok(/const jp = jobParts\(r\), pp = placeParts\(r\);/.test(dr) && /jp\.map\(\(p, i\) => h`<div\$\{p\.edJob \? JOB_ED : ''\}>\$\{p\.job \|\| h`&nbsp;`\}<\/div>\$\{plj\(i\)\}`\)/.test(dr) && /jp\.map\(\(p, i\) => h`\$\{p\.job \? h`<span class="ej">\$\{p\.job\}<\/span>` : ''\}\$\{ple\(i\)\}`\)/.test(dr), 'By Day: the Job cell and the narrow line under the name');
  ok(/: h`<td class="c-job" title="\$\{r\.job_title \|\| ''\}">\$\{r\.job_title \|\| ''\}<\/td>`/.test(dr), "otherwise the day's job as before");
  ok(/const jp = jobParts\(r\), pp = placeParts\(r\);/.test(appFn('empRow')) && /<span class="dj\$\{p\.edJob \? ' edv' : ''\}">\$\{p\.job\}<\/span>/.test(appFn('empRow')), 'By Employee: under the date');
  const tl = appFn('timesLine');
  ok(/C\.shiftParts\(r, jobsFor\(r\)\)/.test(tl) && /<span class="tj\$\{p\.edJob \? ' edv' : ''\}">\$\{p\.job\}<\/span>/.test(tl), 'phones: after each shift\'s times');
  ok(/\.ts td\.c-job > div\{overflow:hidden;text-overflow:ellipsis;line-height:calc\(13px \* 1\.45\)\} \.ts td\.c-job > div \+ div\{margin-top:3px\}/.test(src) && /\n  \.tj\{color:var\(--muted\);font-size:13px\}/.test(src), 'the Job cell lines up with In and Out; the phone tag reads at 13px in --muted');
});
check("the editor: each entry carries the shift's job; an after sends a job only when Gusto does not have the shift on it; a change of only the job is sent, and putting it back sends nothing", () => {
  const me = { email: 'm@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N };
  const s2 = onJob(ES('s2', '16:00', '18:00'), SJ('j-slane', 'Deleaf/Harvest - Slane'));
  const raw = edRow([S1J, s2]);
  const en = C.editorEntries(raw, raw, [], me, ctx);
  eq(en.map(e => [e.job, e.jobTitle, e.gustoJob]), [['j-trim', 'Trimmer', 'j-trim'], ['j-slane', 'Deleaf/Harvest - Slane', 'j-slane']]);
  ok(!('job' in C.entryAfter(en[0], raw.work_date, C.TZ)), "left on its job: no job sent (the server keeps the shift's)");
  const start = en[0].start;
  en[0].job = 'j-slane'; en[0].jobTitle = 'Deleaf/Harvest - Slane';
  ok(C.entryKey(en[0]) !== start, 'a picked job is a change on the form');
  eq(C.entryAfter(en[0], raw.work_date, C.TZ).job, TO_SLANE);
  eq(C.editPlan(raw, en, {}).ops.map(o => [o.action, o.shift_id, o.after.job, o.expect]), [['update', 's1', TO_SLANE, []]], 'a change of only the job is not dropped');
  en[0].job = 'j-trim'; en[0].jobTitle = 'Trimmer';
  ok(C.entryKey(en[0]) === start && !C.editPlan(raw, en, {}).ops.length, 'back on its own job: nothing to send');
  // a shift whose job is not known: no job until one is picked
  const unk = C.editorEntries(edRow([ED_S1]), edRow([ED_S1]), [], me, ctx)[0];
  eq([unk.job, unk.jobTitle, unk.gustoJob, 'job' in C.entryAfter(unk, raw.work_date, C.TZ)], ['', '', '', false]);
  // a new shift: none until picked, then that one
  const n = Object.assign(C.newEntry('n1'), { inT: '19:00', outT: '20:00' });
  ok(!('job' in C.entryAfter(n, raw.work_date, C.TZ)), 'a new shift leaves its job to the browser task');
  n.job = 'j-slane'; n.jobTitle = 'Deleaf/Harvest - Slane';
  eq(C.editPlan(raw, [n], {}).ops.map(o => [o.action, o.after.job]), [['add', TO_SLANE]], 'or takes the job picked');
  // a waiting job change: the form shows the shift on that job; a time changed with it keeps it; Gusto's job again takes it back
  const pend = JCH({ id: 'jp1' }), board = OV(raw, [pend]);
  eq([board.shifts[0].job, board.shifts[0].edited.job, board.shifts[0].edited.in], [TO_SLANE, true, false], 'the board shows the job it waits for, tinted');
  const ep = C.editorEntries(raw, board, [pend], me, ctx);
  eq([ep[0].job, ep[0].gustoJob, ep[0].pendingIds], ['j-slane', 'j-trim', ['jp1']]);
  ep[0].outT = '15:45';
  eq(C.editPlan(raw, ep, {}).ops.map(o => o.after.job), [TO_SLANE], 'a time changed on a shift a waiting job change moved keeps that job');
  ep[0].outT = '15:30'; ep[0].job = 'j-trim'; ep[0].jobTitle = 'Trimmer';
  eq(C.editPlan(raw, ep, {}).ops.map(o => [o.action, 'job' in o.after, o.expect]), [['update', false, ['jp1']]], "back to Gusto's job: an update with none, which takes the waiting one back");
  // a job changed in Gusto since the form opened makes it stale, like a moved time
  ok(C.dayStamp(raw, []) !== C.dayStamp(edRow([onJob(ED_S1, SJ('j-slane', 'Deleaf/Harvest - Slane')), s2]), []), 'a job changed in Gusto since');
  ok(C.dayStamp(raw, []) === C.dayStamp(edRow([onJob(S1J, SJ('j-trim', 'Trimmer', 'gusto')), s2]), []), 'the same job read again is no change');
  eq(C.shiftSnap(S1J).job, { id: 'j-trim', title: 'Trimmer' }, 'before: the shift\'s job as {id, title}');
  ok(!('job' in C.shiftSnap(onJob(ED_S1, SJ(null, 'An old title')))) && !('job' in C.shiftSnap(ED_S1)), 'no id, no job (ts_edit_shape)');
  eq([C.editParts('update', C.shiftSnap(S1J), C.shiftSnap(ED_S1)), C.editParts('update', C.shiftSnap(S1J), Object.assign(C.shiftSnap(ED_S1), { job: TO_SLANE })),
    C.editParts('update', C.shiftSnap(S1J), C.shiftSnap(S1J))], [{ times: 'none', breaks: 'none' }, { times: 'pending', breaks: 'none' }, { times: 'none', breaks: 'none' }], 'the job rides start and end');
});
check("ts_edit_submit with a job (the page's copy, for demo mode): the title is the person's, an update without one keeps the shift's, the server's refusals, a job-only change waits, an add on another job is another add", () => {
  const s2 = ES('s2', '16:00', '18:00'), raw = edRow([S1J, s2]);
  const ctx = (id, extra) => Object.assign({ email: 'm@wizardtrees.com', now: NOW_N, today: '2026-10-07', id, jobs: PJ }, extra || {});
  const up = (job, o) => ({ shift_id: 's1', action: 'update', after: Object.assign(C.shiftSnap(ED_S1), job === undefined ? {} : { job }, o || {}) });
  const no = (input, extra) => C.submitEdit([], raw, input, ctx('x', extra)).error || '';
  const r1 = C.submitEdit([], raw, up({ id: 'j-slane', title: 'typed in the browser' }), ctx('j1'));
  ok(r1.ok, r1.error);
  eq(Object.keys(r1.edit).sort(), [...EDIT_COLS].sort(), 'a ts_edits row (no new column)');
  eq([r1.edit.before.job, r1.edit.after.job, r1.edit.times_status, r1.edit.breaks_status, C.editStatus(r1.edit)], [{ id: 'j-trim', title: 'Trimmer' }, TO_SLANE, 'pending', 'none', 'pending'], "a job-only change waits on the times part, with the person's title");
  const r2 = C.submitEdit([], raw, up(undefined, { out: EP('15:45') }), ctx('j2'));
  eq([r2.edit.after.job, C.jobChange(r2.edit), r2.edit.times_status], [{ id: 'j-trim', title: 'Trimmer' }, null, 'pending'], "no job given: the shift keeps its own (before's)");
  ok(C.submitEdit([], raw, up({ id: 'j-trim' }, { out: EP('15:45') }), ctx('j3', { jobs: null })).ok, "the shift's own job again is the same as none, even with no jobs loaded");
  eq([no(up({ id: 'j-trim' })), no(up(null))], ['Nothing changed: the shift already has these times and breaks.', 'Nothing changed: the shift already has these times and breaks.'], 'its own job, or null: nothing changed');
  eq([no(up({ id: 'j-slane' }), { jobs: null }), no(up({ id: 'nope' })), no(up('j-slane')), no(up({ id: 'j-imp' }))],
    [C.JOB_NOT_LOADED, C.JOB_NOT_THEIRS, C.JOB_NOT_THEIRS, 'That job starts on Oct 8 in Gusto, after this day.'], "the server's refusals");
  eq([C.JOB_NOT_LOADED, C.JOB_NOT_THEIRS, C.jobStartsText('2026-10-26')], ["This person's Gusto jobs are not loaded yet, so the job can't be changed here.", "That job is not one of this person's jobs in Gusto.", 'That job starts on Oct 26 in Gusto, after this day.']);
  ok(C.submitEdit([], raw, up({ id: 'j-imp' }), ctx('j4', { jobs: C.personJobs({ jobs: [JB('j-trim', 'Trimmer', { primary: true }), JB('j-imp', 'Imperial job', { start: '2026-10-06' })] }) })).ok, 'a job that starts on the day itself is fine');
  // a shift whose job is not known: before has none, and a picked one is a change
  const r5 = C.submitEdit([], edRow([ED_S1]), up({ id: 'j-slane' }), ctx('j5'));
  eq(['job' in r5.edit.before, r5.edit.after.job, r5.edit.times_status, C.describeEdit(r5.edit, C.TZ)], [false, TO_SLANE, 'pending', ['Job not known yet → Deleaf/Harvest - Slane']]);
  // adds: none = the browser task picks; another job is another add; the same job is the same add
  const add = job => ({ action: 'add', after: Object.assign(AFTER('19:00', '20:00'), job ? { job } : {}) });
  const a1 = C.submitEdit([], raw, add(), ctx('a1'));
  ok(a1.ok && !('job' in a1.edit.after), 'an add without a job leaves it to the browser task');
  const a2 = C.submitEdit(a1.edits, raw, add({ id: 'j-slane' }), ctx('a2'));
  ok(a2.ok, 'the same shift on a picked job is not the same add: ' + a2.error);
  eq(a2.edit.after.job, TO_SLANE);
  eq(C.submitEdit(a2.edits, raw, add({ id: 'j-slane', title: 'x' }), ctx('a3')).error, 'This shift is already waiting to be added.', 'on the same job it is');
  eq(C.submitEdit([], raw, add({ id: 'j-imp' }), ctx('a4')).error, 'That job starts on Oct 8 in Gusto, after this day.', 'an add is checked the same way');
  if (SQL_JOBS) {
    const sql = SQL_JOBS.replace(/''/g, "'");
    for (const m of [C.JOB_NOT_LOADED, C.JOB_NOT_THEIRS]) ok(sql.includes(m), 'supabase/ts-edit-jobs.sql does not say ' + J(m));
    ok(/That job starts on % in Gusto, after this day\./.test(sql) && /'Mon FMDD'/.test(sql), 'the start refusal, dated like fmtMonthDay');
    ok(/Nothing changed: the shift already has these times and breaks/.test(sql), 'the "Nothing changed" the page reads (from a server without the file: not switched on yet) is the same words');
  }
});
check('the board shows a waiting job change (tinted), keeps a shift\'s job through a change of its breaks, and a Needs a look on a job clears only once Gusto has that job', () => {
  const raw = edRow([S1J], { job_title: 'Trimmer' });
  const o = OV(raw, [JCH()]);
  eq([o.shifts[0].job, o.shifts[0].edited.job, o.shifts[0].edited.in, o.shifts[0].edited.out, o.worked_min, o.edit.pending.length], [TO_SLANE, true, false, false, raw.worked_min, 1], 'hours as they were, the Pending pill');
  eq(C.shiftParts(o, PJ).map(p => [p.job, p.edJob, p.edIn, p.edOut]), [['Deleaf/Harvest - Slane', true, false, false]], 'only the job is tinted');
  const bk = ED({ id: 'bk', before: C.shiftSnap(S1J), after: Object.assign(C.shiftSnap(S1J), { breaks: C.shiftSnap(S1J).breaks.slice(1) }), breaks_status: 'pending' });
  const ob = OV(raw, [bk]);
  eq([ob.shifts[0].job, 'job' in ob.shifts[0].edited], [S1J.job, false], "a change of its breaks: the shift's own job stays");
  const att = JCH({ times_status: 'conflict', times_error: "Gusto changed the shift's job since the manager made this edit" });
  eq(OV(raw, [att]).edit.attention.length, 1, 'Gusto still has the old job: Needs a look');
  const fixed = edRow([onJob(ED_S1, SJ('j-slane', 'Deleaf/Harvest - Slane', 'gusto'))], { job_title: 'Trimmer' });
  ok(OV(fixed, [att]) === fixed, 'Gusto has that job now: no look');
  // an add on a picked job shows on it
  const ad = ED({ id: 'ad', action: 'add', shift_id: null, before: null, after: Object.assign(AFTER('16:00', '18:00'), { job: TO_SLANE }), times_status: 'pending' });
  const oa = OV(raw, [ad]);
  eq(oa.shifts.map(s => [s.job && s.job.id, !!(s.edited && s.edited.job)]), [['j-trim', false], ['j-slane', true]]);
});
check("a waiting change of only the times shows the job Gusto has now, not the one the server copied into it, and the next save sends none (review 2026-10-30: it sent the old job back)", () => {
  const me = { email: 'm@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N };
  // its end moved here with no job picked, on Slane: the server copies the shift's job into after (no change of job)
  const was = onJob(ED_S1, SJ('j-slane', 'Deleaf/Harvest - Slane'));
  const tm = ED({ id: 'tm', before: C.shiftSnap(was), after: Object.assign(C.shiftSnap(was), { out: EP('16:00') }), times_status: 'pending' });
  eq([tm.after.job, C.jobChange(tm)], [TO_SLANE, null]);
  // since then Gusto has the shift on Imperial (the sync wrote it), and the change still waits
  const raw = edRow([onJob(ED_S1, SJ('j-imp', 'Deleaf/Harvest - Imperial', 'gusto'))]);
  const board = OV(raw, [tm]);
  eq([board.shifts[0].job.id, 'job' in board.shifts[0].edited, board.shifts[0].edited.out], ['j-imp', false, true], "Gusto's job, untinted (the end is)");
  eq(C.shiftParts(board, PJ).map(p => [p.job, p.edJob]), [['Deleaf/Harvest - Imperial', false]]);
  const sent = OV(raw, [Object.assign({}, tm, { times_status: 'applied', times_applied_at: '2026-10-07T19:05:00Z' })]);
  eq([sent.shifts[0].edited.times, sent.shifts[0].job.id, 'job' in sent.shifts[0].edited], ['sent', 'j-imp', false], 'and while it is sent');
  const en = C.editorEntries(raw, board, [tm], me, ctx);
  eq([en[0].job, en[0].gustoJob, en[0].pendingIds], ['j-imp', 'j-imp', ['tm']]);
  en[0].outT = '16:15';
  eq(C.editPlan(raw, en, {}).ops.map(o => [o.action, 'job' in o.after, o.expect]), [['update', false, ['tm']]], 'another time change sends no job');
  // a real change of job still shows (and keeps sending) the job it waits for
  const jb = OV(raw, [JCH()]);
  eq([jb.shifts[0].job, jb.shifts[0].edited.job], [TO_SLANE, true]);
});
check('a job change in words: Job <old> → <new> (not known yet, when it was not); an add on a picked job: Job <title>; its part reads Job (or Start, end and job); held while the worker holds jobs (never Late then), and Save says so', () => {
  const jc = JCH();
  eq(C.describeEdit(jc, C.TZ), ['Job Trimmer → Deleaf/Harvest - Slane']);
  const both = JCH({ after: Object.assign(C.shiftSnap(ED_S1), { out: EP('15:45'), job: TO_SLANE }) });
  eq(C.describeEdit(both, C.TZ), ['End 3:30 PM → 3:45 PM', 'Job Trimmer → Deleaf/Harvest - Slane'], 'times first, then the job, then breaks');
  eq(C.describeEdit(JCH({ before: C.shiftSnap(onJob(ED_S1, SJ('j-blank', ''))) }), C.TZ), ['Job No job title → Deleaf/Harvest - Slane']);
  eq(C.describeEdit(JCH({ before: C.shiftSnap(ED_S1) }), C.TZ), ['Job not known yet → Deleaf/Harvest - Slane'], "the shift's job was not known");
  eq(C.describeEdit(ED({ before: C.shiftSnap(S1J), after: C.shiftSnap(S1J) }), C.TZ), ['Back to what Gusto has'], 'the same job: no job line');
  const add = ED({ action: 'add', shift_id: null, before: null, after: Object.assign(AFTER('19:00', '20:00', [['19:30', '19:40', 'rest']]), { job: TO_SLANE }), times_status: 'pending', breaks_status: 'pending' });
  eq(C.describeEdit(add, C.TZ), ['Add a shift 7:00 PM - 8:00 PM', 'with rest 7:30-7:40', 'Job Deleaf/Harvest - Slane']);
  eq(C.describeEdit(Object.assign({}, add, { after: AFTER('19:00', '20:00') }), C.TZ), ['Add a shift 7:00 PM - 8:00 PM'], 'none picked: as before');
  eq(C.jobChange(add), { from: null, to: TO_SLANE });
  eq([C.jobChange(ED({ action: 'delete' })), C.jobChange(ED({ action: 'note', after: null })), C.jobChange(null)], [null, null, null]);
  // the part, while it waits and after
  eq(C.editPartLines(jc, C.TZ, NOW_N), ['Job: going to Gusto at 9 AM today']);
  eq(C.editPartLines(both, C.TZ, NOW_N), ['Start, end and job: going to Gusto at 9 AM today']);
  eq(C.editPartLines(JCH({ breaks_status: 'pending' }), C.TZ, NOW_N), ['Job and breaks: going to Gusto at 9 AM today']);
  eq(C.editPartLines(JCH({ after: both.after, breaks_status: 'pending' }), C.TZ, NOW_N), ['Start, end, job and breaks: going to Gusto at 9 AM today']);
  eq(C.editPartLines(JCH({ times_status: 'applied' }), C.TZ, NOW_N), ['Job: in Gusto']);
  eq(C.editPartLines(JCH({ times_status: 'conflict', times_error: "Gusto changed the shift's job since the manager made this edit" }), C.TZ, NOW_N), ["Job: Gusto changed the shift's job since the manager made this edit"]);
  eq(C.editPartLines(ED({ times_status: 'pending', after: AFTER('07:30', '15:30') }), C.TZ, NOW_N), ['Start and end: going to Gusto at 9 AM today'], 'a change of times only reads as before');
  eq(C.editPartLines(add, C.TZ, NOW_N), ['The new shift: going to Gusto at 9 AM today'], 'an add reads as before');
  // held: the page's EDIT_PROVEN.job / .nyJob (here: California held, New York not)
  C.setJobHeld(e => e.region !== 'NY');
  try {
    eq(C.editPartLines(jc, C.TZ, '2026-10-07T19:40:00Z'), ['Job: waits for the first job run Gianni watches'], 'not a run time it will not keep');
    eq(C.editPartLines(JCH({ breaks_status: 'pending' }), C.TZ, NOW_N), ['Job and breaks: waits for the first job run Gianni watches'], 'the whole change waits');
    ok(C.jobIsHeld(jc) && C.jobIsHeld(add) && !C.editLate(jc, '2026-10-08T19:40:00Z'), 'held: never Late');
    ok(!C.jobIsHeld(ED({ times_status: 'pending', after: AFTER('07:30', '15:30') })) && !C.jobIsHeld(JCH({ times_status: 'applying' })) && !C.jobIsHeld(JCH({ region: 'NY' })), 'only a waiting job change in a held region');
    eq(C.saveMessage([{ op: { type: 'submit' }, edit: jc }], 'at noon today'), 'Saved. It waits for the first job run Gianni watches, then goes to Gusto.');
    eq(C.saveMessage([{ op: { type: 'submit' }, edit: jc }, { op: { type: 'submit' }, edit: ED({ id: 'o1', times_status: 'pending' }) }], 'at noon today'),
      'Saved. It goes to Gusto at noon today and shows as Pending until then. A job change waits for the first job run Gianni watches.');
    eq(C.saveMessage([{ op: { type: 'submit' }, edit: ED({ id: 'o1', times_status: 'pending' }) }], 'at noon today'), 'Saved. It goes to Gusto at noon today and shows as Pending until then.', 'no job change: as before');
  } finally { C.setJobHeld(null); }
  ok(!C.jobIsHeld(jc) && C.editLate(jc, '2026-10-08T19:40:00Z'), 'not held: a run that passed makes it late, as any change');
});
check('demo: some people have 2-3 Gusto jobs (made-up ids), every shift on a job of theirs as the sync writes it (or not known yet), and one shift waits to move to another job', () => {
  const pOf = r => demo.people.find(p => p.company === r.company && p.employee_uuid === r.employee_uuid);
  const multi = demo.people.filter(p => p.jobs.length > 1);
  ok(multi.length >= 3 && multi.some(p => p.jobs.length === 3), 'several people with more than one job: ' + multi.length);
  for (const p of demo.people) {
    eq(C.personJobs(p), p.jobs, p.name + ': in ts_people.jobs order');
    eq(p.jobs.filter(j => j.primary).length, 1, p.name + ': one primary');
    for (const j of p.jobs) { ok(/^demo-job-\d+$/.test(j.id), 'made-up id ' + j.id); eq(Object.keys(j).sort(), ['id', 'primary', 'start', 'title'], 'job keys'); }
  }
  ok(demo.people.some(p => p.jobs.some(j => j.title === '')) && demo.people.some(p => p.jobs.some(j => j.start)), 'a job with no title, and one added lately');
  let unknown = 0;
  for (const r of demo.rows) for (const s of r.shifts) {
    const p = pOf(r);
    if (!('job' in s)) { unknown++; ok(p.jobs.length > 1, r.id + ': only a person with several jobs has a shift whose job is not known'); continue; }
    eq(Object.keys(s.job).sort(), ['id', 'src', 'title'], 'shift job keys');
    const j = p.jobs.find(x => x.id === s.job.id);
    ok(j && j.title === s.job.title && (!j.start || j.start <= r.work_date), r.id + ': a job of theirs, started by the day');
    ok(s.job.src === 'only' ? p.jobs.length === 1 : ['csv', 'gusto'].includes(s.job.src), r.id + ' src ' + s.job.src);
  }
  ok(unknown > 0, 'a shift whose job is not known yet');
  ok(demo.rows.some(r => r.shifts.length > 1 && new Set(r.shifts.map(s => s.job && s.job.id)).size > 1), 'a day with shifts on two jobs');
  ok(demo.rows.some(r => C.shiftJobsShown(r, C.personJobs(pOf(r)))) && demo.rows.some(r => !C.shiftJobsShown(r, C.personJobs(pOf(r)))), 'days that show each shift\'s job, and days that do not');
  const je = demo.edits.filter(e => C.jobChange(e));
  eq(je.map(e => [e.action, C.editStatus(e), e.times_status, e.breaks_status]), [['update', 'pending', 'pending', 'none']], 'one waiting job change');
  ok(C.fullViewer(demo.access.find(a => a.email === je[0].created_by)), 'by a full viewer: a manager cannot pick a job until job changes are proven');
  eq(C.describeEdit(je[0], C.TZ), ['Job Deleaf/Harvest - Slane → Deleaf/Harvest - Imperial']);
  const r = C.normRow(demo.rows.find(x => x.id === je[0].day_id)), mine = pOf(r);
  ok(mine.jobs.some(j => j.id === je[0].after.job.id && j.title === je[0].after.job.title), 'the job is one of theirs, with their title');
  const o = C.overlayDay(r, demo.edits.filter(e => e.day_id === r.id), { today: demo.todays.CA });
  eq(C.shiftParts(o, C.personJobs(mine)).map(p => [p.job, p.edJob]), [['Deleaf/Harvest - Imperial', true]], 'the board shows it');
  // the demo page saves another the same way (runEditOp passes the person's jobs), and refuses one that started later
  const other = C.normRow(demo.rows.filter(x => x.employee_uuid === r.employee_uuid && x.id !== r.id && !x.open && x.shifts.length === 1 && x.shifts[0].job && C.canEditDate(x.work_date, demo.todays.CA))[0]);
  const back = mine.jobs.find(j => j.id !== other.shifts[0].job.id);
  const sv = C.submitEdit(demo.edits, other, { shift_id: other.shifts[0].id, action: 'update', after: Object.assign(C.shiftSnap(other.shifts[0]), { job: { id: back.id } }) },
    { email: 'demo.owner@wizardtrees.com', now: NOW, id: 'demo-edit-901', jobs: C.personJobs(mine) });
  ok(sv.ok && sv.edit.after.job.title === back.title, sv.error);
  const late = demo.people.find(p => p.jobs.some(j => j.start)), lj = late.jobs.find(j => j.start);
  const ld = C.normRow(demo.rows.filter(x => x.employee_uuid === late.employee_uuid && x.work_date < lj.start && !x.open && x.shifts.length === 1 && C.canEditDate(x.work_date, demo.todays.CA))[0]);
  eq(C.submitEdit(demo.edits, ld, { shift_id: ld.shifts[0].id, action: 'update', after: Object.assign(C.shiftSnap(ld.shifts[0]), { job: { id: lj.id } }) },
    { email: 'demo.owner@wizardtrees.com', now: NOW, id: 'demo-edit-902', jobs: C.personJobs(late) }).error, C.jobStartsText(lj.start), 'a job added lately cannot take an earlier day');
  ok(/C\.submitEdit\(list, raw, \{ shift_id: op\.shift_id, action: op\.action, after: op\.after, note, expect: op\.expect \}, \{ email: who\.email, now, id: 'demo-edit-' \+ \(\+\+demoSeq\), jobs: jobsFor\(raw\),/.test(appFn('runEditOp')), 'the demo page passes the person\'s jobs');
});
// The page's own job functions, run as written with stand-ins: who is signed in and the person's jobs. proven: EDIT_PROVEN
// as it will be after a supervised run.
function jobPage(me, jobs, proven) {
  const app = block('ts-app'), pick = re => { const m = app.match(re); if (!m) throw new Error('not in ts-app: ' + re); return m[0]; };
  const code = [proven ? 'const EDIT_PROVEN = ' + J(proven) + ';' : pick(/const EDIT_PROVEN = \{[\s\S]*?\};/), pick(/const rowRegion = [^\n]*\n/),
    'const E = { pickMsg: {} };', pick(/const JOB_NOT_PICKED = [^\n]*\n/), appFn('pickErrHtml'), appFn('jobItems'),
    appFn('mayEdit'), appFn('mayJob'), appFn('jobPick'), appFn('jobField'), appFn('jobTag'), 'return { EDIT_PROVEN, mayEdit, mayJob, jobPick, jobField, jobTag, jobItems };'].join('\n');
  return new Function('C', 'h', 'actor', 'jobsFor', code)(C, C.h, () => me, () => jobs);
}
check('the Job pick: for a person with more than one job (loaded), on a shift that can be changed and on a new one; a job held until proven (admins and full viewers now, CA and NY apart); a later job listed but off; Job not known yet', () => {
  const mgr = { email: 'm@wizardtrees.com', is_admin: false, active: true, grants: [{ company: 'filifera', department: 'Trim' }] };
  const fv = { email: 'v@wizardtrees.com', is_admin: false, active: true, grants: [{ company: '*', department: '*' }] }, admin = { email: 'boss@wizardtrees.com', is_admin: true, active: true, grants: [] };
  const ca = edRow([S1J]), ny = edRow([S1J], { id: 'wtny:e1:2026-10-06', company: 'wtny', region: 'NY' });
  const me = { email: 'boss@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N };
  const en = C.editorEntries(ca, ca, [], me, ctx)[0];
  const P = jobPage(mgr, PJ);
  eq([P.EDIT_PROVEN.job, P.EDIT_PROVEN.nyJob, P.EDIT_PROVEN.addJob, P.EDIT_PROVEN.nyAddJob], [true, false, true, false], 'California proven (CA:job 11/4, CA:add-job 11/6; switched on 11/23), New York not yet');
  eq([P.mayJob(ca), P.mayJob(ny)], [true, false], 'a California manager: the Job pick now; New York days wait for NY:job');
  ok(/data-pick="job"/.test(String(P.jobField(en, ca, 'Shift 1'))), 'a California manager sees the pick');
  const none = Object.assign({}, P.EDIT_PROVEN, { job: false, addJob: false });
  eq([jobPage(mgr, PJ, none).mayJob(ca), jobPage(mgr, PJ, none).mayJob(ny), String(jobPage(mgr, PJ, none).jobField(en, ca, 'Shift 1'))], [false, false, ''], 'before a proof: a manager has no Job pick');
  eq([jobPage(admin, PJ).mayJob(ca), jobPage(admin, PJ).mayJob(ny), jobPage(fv, PJ).mayJob(ca)], [true, true, true], 'admins and full viewers: now');
  const caOnly = Object.assign({}, P.EDIT_PROVEN, { job: true, addJob: false });
  eq([jobPage(mgr, PJ, caOnly).mayJob(ca), jobPage(mgr, PJ, caOnly).mayJob(ny), jobPage(mgr, PJ, Object.assign({}, caOnly, { nyJob: true })).mayJob(ny)], [true, false, true], 'once CA:job is proven, California days; New York days wait for NY:job');
  eq([String(jobPage(admin, [PJ[0]]).jobField(en, ca, 'Shift 1')), String(jobPage(admin, null).jobField(en, ca, 'Shift 1'))], ['', ''], 'one job, or jobs not loaded: no pick');
  const html = String(jobPage(admin, PJ).jobField(en, ca, 'Shift 1'));
  // 2026-11-16: a typable box with its list (Gianni's rule: every dropdown is typable), never a <select>
  ok(/^<div class="ed-job"><label class="ed-f"><span>Job<\/span><input type="text" class="pick" data-ek="e1" data-ef="job" data-pick="job" list="edJob-e1" value="Trimmer"[^>]*aria-label="Shift 1 job"><\/label><datalist id="edJob-e1">/.test(html) && !/<select/.test(html), 'a typable box the editor reads: ' + html);
  eq([...html.matchAll(/<option value="([^"]*)"><\/option>/g)].map(m => m[1]), ['Trimmer', 'No job title', 'Deleaf/Harvest - Slane'], 'primary first, its own job showing; the list shows only jobs that can be picked');
  const its = jobPage(admin, PJ).jobItems(en, ca, PJ);
  eq(its.map(x => [x.value, x.label, x.why]), [['j-trim', 'Trimmer', ''], ['j-blank', 'No job title', ''], ['j-imp', 'Deleaf/Harvest - Imperial (from Oct 8)', C.jobStartsText('2026-10-08')], ['j-slane', 'Deleaf/Harvest - Slane', '']], 'a later job, typed, is refused with the day it starts');
  eq(C.pickFrom(its, 'imperial', x => x.label).item.why, C.jobStartsText('2026-10-08'), 'typed: found, and refused for its day');
  eq([C.pickFrom(its, 'slane', x => x.label).item.value, C.pickFrom(its, 'deleaf', x => x.label).why, C.pickFrom(its, 'TRIMMER', x => x.label).item.value], ['j-slane', 'many', 'j-trim'], 'typed: contains, too many, any case');
  const unk = C.editorEntries(edRow([ED_S1]), edRow([ED_S1]), [], me, ctx)[0];
  ok(/^<div class="ed-job"><label class="ed-f"><span>Job<\/span><input type="text" class="pick"[^>]* value="" data-ph="Job not known yet" placeholder="Job not known yet"/.test(String(jobPage(admin, PJ).jobField(unk, ca, 'Shift 1'))), 'a shift whose job is not known yet');
  const n = Object.assign(C.newEntry('n1'), { inT: '19:00', outT: '20:00' });
  ok(/value="Not picked \(the day&#39;s job, else their primary one\)"/.test(String(jobPage(admin, PJ).jobField(n, ca, 'New shift'))) && /<option value="Not picked \(the day&#39;s job, else their primary one\)"><\/option><option value="Trimmer">/.test(String(jobPage(admin, PJ).jobField(n, ca, 'New shift'))), 'a new shift: Not picked, the browser task picks as before');
  // a new shift's pick is the worker's 'add-job', proven apart: CA:job alone does not offer it to a manager
  const addOk = Object.assign({}, caOnly, { addJob: true });
  eq([jobPage(mgr, PJ, caOnly).mayJob(ca, true), String(jobPage(mgr, PJ, caOnly).jobField(n, ca, 'New shift')), String(jobPage(mgr, PJ, caOnly).jobField(Object.assign({}, n, { kind: 'add' }), ca, 'Added shift'))],
    [false, '', ''], 'CA:job proven, CA:add-job not: a manager has no pick on a new shift (nor a waiting add)');
  eq([jobPage(mgr, PJ, addOk).mayJob(ca, true), jobPage(mgr, PJ, addOk).mayJob(ny, true), jobPage(mgr, PJ, Object.assign({}, addOk, { nyAddJob: true })).mayJob(ny, true), jobPage(mgr, PJ, { addJob: true }).mayJob(ca)],
    [true, false, true, false], 'once CA:add-job is proven, on California days; New York waits for NY:add-job; moving a shift still needs CA:job');
  ok(/<input type="text" class="pick" data-ek="n1" data-ef="job" data-pick="job"/.test(String(jobPage(mgr, PJ, addOk).jobField(n, ca, 'New shift'))) && /data-pick="job"/.test(String(jobPage(admin, PJ).jobField(n, ny, 'New shift'))), 'then the pick, as admins have it now');
  for (const [what, x] of [['read-only', { readonly: 'sent' }], ['waiting to be deleted', { del: true }], ['split at midnight', { split: { role: 'first', fix: true } }]])
    eq(String(jobPage(admin, PJ).jobField(Object.assign({}, en, x), ca, 'Shift 1')), '', 'none on a shift ' + what);
  // the header tag: where no pick says it
  eq([String(jobPage(admin, PJ).jobTag(en, ca)), String(jobPage(admin, PJ).jobTag(unk, ca)), String(jobPage(admin, [PJ[0]]).jobTag(en, edRow([S1J], { job_title: 'Trimmer' })))],
    ['<span class="ed-jt">Trimmer</span>', '<span class="ed-jt">Job not known yet</span>', ''], "the shift's job, Job not known yet, or nothing on a one-job day");
  // wiring: entryHtml puts the pick under the times and the tag after the label; typing keeps everything else
  const eh = appFn('entryHtml');
  ok(/const raw = dayRaw\(E\.rowId\), jf = jobField\(en, raw, label\), pl = placeOfEntry\(en\);/.test(eh) && /const pend = h`\$\{jf \? '' : jobTag\(en, raw\)\}/.test(eh) && /<\/div>\n\s+\$\{jf\}\$\{plh\}\n/.test(eh), 'the pick under the start and end; the tag beside the label (read-only shifts too)');
  ok(/if \(kind === 'job'\) \{/.test(appFn('pickerOf')) && /set: v => \{ const it = items\.find\(x => x\.value === v\); en\.job = v; en\.jobTitle = it \? it\.title : ''; \}/.test(appFn('pickerOf'))
    && /const changed = e\.type === 'input' \? pickInput\(t\) : pickCommit\(t\);/.test(appFn('onEditorInput')), 'picking a job sets only the job (no re-render)');
  const app = block('ts-app');
  ok(/function mayJob\(r, add\) \{ return add \? mayEdit\('addJob'\) && \(rowRegion\(r\) !== 'NY' \|\| mayEdit\('nyAddJob'\)\) : mayEdit\('job'\) && \(rowRegion\(r\) !== 'NY' \|\| mayEdit\('nyJob'\)\); \}/.test(app), 'mayJob');
  ok(/function jobPick\(r, add\) \{ const jobs = jobsFor\(r\); return jobs && jobs\.length > 1 && mayJob\(r, add\) \? jobs : null; \}/.test(app) && /jobPick\(raw, en\.kind !== 'shift'\)/.test(appFn('jobField')), "jobPick asks about an add for a shift that is not Gusto's yet");
  ok(/\.ed-job \.ed-f select\{min-width:0\}/.test(src.match(new RegExp(PHONE_CSS.replace(/[()]/g, '\\$&') + '\\{([\\s\\S]*?)\\n  \\}\\n'))[1]), 'the pick fits a phone');
});
// The page's own rule for a job change the worker holds (its C.setJobHeld call), run as written. proven: EDIT_PROVEN as
// it will be after a supervised run.
function jobHeldRule(proven) {
  const m = block('ts-app').match(/C\.setJobHeld\((e => \{[\s\S]*?\})\);\n/);
  if (!m) throw new Error('no C.setJobHeld in ts-app');
  return new Function('EDIT_PROVEN', 'S', 'rowRegion', 'return ' + m[1] + ';')(proven, { rows: new Map() }, r => r.region || C.regionOfCompany(r.company));
}
const ADD_ON = o => ED(Object.assign({ id: 'aj', action: 'add', shift_id: null, before: null, after: Object.assign(AFTER('16:00', '18:00'), { job: TO_SLANE }), times_status: 'pending' }, o));
check("a waiting job change says it waits while the worker holds its kind: a shift moved to another job ('job'), or a new shift on a picked one ('add-job'), each in California and New York apart (review 2026-10-30)", () => {
  const ny = { region: 'NY', company: 'wtny', day_id: 'wtny:e1:2026-10-06' };
  const held = proven => { const f = jobHeldRule(proven); return [JCH(), JCH(ny), ADD_ON(), ADD_ON(ny)].map(f); };
  eq(held({ job: false, nyJob: false, addJob: false, nyAddJob: false }), [true, true, true, true], 'none proven');
  eq(held({ job: true, nyJob: false, addJob: false, nyAddJob: false }), [false, true, true, true], 'CA:job: a California move goes, an add on a picked job still waits');
  eq(held({ job: true, nyJob: true, addJob: true, nyAddJob: false }), [false, false, false, true]);
  eq(held({ job: false, nyJob: false, addJob: true, nyAddJob: true }), [true, true, false, false], 'CA:add-job and NY:add-job, no move proven');
  // the add the review found: CA:job proven, CA:add-job not. It waits (never Late), and never promises a run time
  C.setJobHeld(jobHeldRule({ job: true, nyJob: false, addJob: false, nyAddJob: false }));
  try {
    eq([C.editPartLines(ADD_ON(), C.TZ, NOW_N), C.editLate(ADD_ON(), '2026-10-07T20:00:00Z')], [['The new shift: waits for the first job run Gianni watches'], false]);
    eq([C.editPartLines(JCH(), C.TZ, NOW_N), C.editLate(JCH(), '2026-10-07T20:00:00Z')], [['Job: going to Gusto at 9 AM today'], true], 'a move of a California shift goes at the next run');
  } finally { C.setJobHeld(null); }
});
check('page: ts_people is read with its jobs (and without, before supabase/ts-edit-jobs.sql); a job goes in p_after; the server\'s job refusals and an older server read plainly', () => {
  const lm = appFn('loadMeta');
  ok(/people\('company,employee_uuid,name,department,job_title,active,jobs'\)\.catch\(e => \{ if \(!noJobsColumn\(e\)\) throw e; return people\('company,employee_uuid,name,department,job_title,active'\); \}\)/.test(lm), 'with jobs, else as before');
  ok(/const noJobsColumn = e => \/42703\|PGRST204\/\.test\(String\(\(e && e\.code\) \|\| ''\)\) && \/\\bjobs\\b\/\.test\(errText\(e\)\);/.test(block('ts-app')), 'only a missing jobs column falls back (any other error still shows)');
  const ro = appFn('runEditOp');
  ok(/: \/jobs are not loaded yet\/i\.test\(errText\(error\)\) \? C\.JOB_NOT_LOADED/.test(ro) && /: \/not one of this person\.s jobs\/i\.test\(errText\(error\)\) \? C\.JOB_NOT_THEIRS/.test(ro), "the server's refusals");
  ok(/: op\.after && op\.after\.job && \/Nothing changed\/i\.test\(errText\(error\)\) \? 'Changing jobs is not switched on yet\.'/.test(ro), 'a server without the file: not switched on yet');
  ok(/p_after: op\.after/.test(ro), 'the job rides p_after (no new argument: the signature stays)');
  ok(/C\.saveMessage\(done, C\.nextEditRun\(Date\.now\(\), C\.rowTz\(raw\)\)\)/.test(appFn('saveDayEdits')), 'Save says when (or that a job change waits)');
});
// its twin: the daily list's describeChange (~/gusto-sync/ts-edit-mail.mjs, or TS_GUSTO_SYNC_DIR's) must read a job change
// as the board does, once it knows jobs (until then it reads one as "Back to what Gusto has", and this is skipped)
{
  const dir = process.env.TS_GUSTO_SYNC_DIR || path.join(os.homedir(), 'gusto-sync'), where = dir.replace(os.homedir(), '~');
  let mail = null;
  try { const f = path.join(dir, 'ts-edit-mail.mjs'); mail = fs.existsSync(f) ? await import(pathToFileURL(f).href) : null; } catch (e) { console.log('          (ts-edit-mail.mjs did not load: ' + String((e && e.message) || e).split('\n')[0] + ')'); }
  check('a job change reads the same in the daily list as on the board (where ' + where + ' knows jobs)', () => {
    const samples = [JCH(), JCH({ after: Object.assign(C.shiftSnap(ED_S1), { out: EP('15:45'), job: TO_SLANE }) }), JCH({ before: C.shiftSnap(onJob(ED_S1, SJ('j-blank', ''))) }), JCH({ before: C.shiftSnap(ED_S1) }),
      ED({ action: 'add', shift_id: null, before: null, after: Object.assign(AFTER('19:00', '20:00', [['19:30', '19:40', 'rest']]), { job: TO_SLANE }), times_status: 'pending' })];
    if (!mail || typeof mail.describeChange !== 'function' || !/^Job /.test((mail.describeChange(samples[0]) || [])[0] || '')) { console.log('          (skipped: the daily list in ' + where + ' does not read jobs yet)'); return true; }
    for (const e of samples) eq(mail.describeChange(e), C.describeEdit(e, C.TZ), J(e.after));
  });
  // and the browser task's job kinds (WRITE_KINDS, ts-edit-plan.mjs) are the ones the page holds and offers by: each has its
  // pair of EDIT_PROVEN flags, and the page holds a job change exactly when the browser task's heldKinds does (CA proven
  // before NY, as Gianni sets them; adding a shift proven, as it is). An add on the very job the browser task would have
  // picked is no 'add-job' there, and the page cannot tell: it says that one waits (the run sends it).
  let plan = null;
  try { const f = path.join(dir, 'ts-edit-plan.mjs'); plan = fs.existsSync(f) ? await import(pathToFileURL(f).href) : null; } catch (e) { console.log('          (ts-edit-plan.mjs did not load: ' + String((e && e.message) || e).split('\n')[0] + ')'); }
  check('the page holds job changes by the browser task\'s own job kinds (where ' + where + ' knows jobs)', () => {
    const kinds = plan && plan.WRITE_KINDS ? Object.keys(plan.WRITE_KINDS).filter(k => /job/.test(k)).sort() : [];
    if (!kinds.includes('job') || typeof plan.heldKinds !== 'function' || typeof plan.provenSet !== 'function') { console.log('          (skipped: the browser task in ' + where + ' has no job kinds yet)'); return true; }
    const FLAGS = { job: ['job', 'nyJob'], 'add-job': ['addJob', 'nyAddJob'] };
    const page = jobPage(null, null).EDIT_PROVEN;
    eq(Object.keys(FLAGS).filter(k => FLAGS[k].every(f => f in page)).sort(), kinds, 'a pair of EDIT_PROVEN flags for each job kind, and no other');
    const writes = e => e.action === 'add' ? ['add-shift', 'add-job'] : ['job'];
    for (const ca of [[], ['job'], ['add-job'], ['job', 'add-job']]) for (const ny of [[], ...ca.map(k => [k]), ca]) {
      const proven = plan.provenSet({ proven: ['CA:add-shift', 'NY:add-shift', ...ca.map(k => 'CA:' + k), ...ny.map(k => 'NY:' + k)].map(kind => ({ kind })) });
      const flags = {};
      for (const k of kinds) { flags[FLAGS[k][0]] = ca.includes(k); flags[FLAGS[k][1]] = ny.includes(k); }
      const rule = jobHeldRule(flags);
      for (const e of [JCH(), JCH({ region: 'NY' }), ADD_ON(), ADD_ON({ region: 'NY' })])
        eq(rule(e), plan.heldKinds({ kind: e.action === 'add' ? 'add' : 'edit', writeKinds: writes(e) }, e.region, proven).length > 0, e.action + ' ' + e.region + ' with CA ' + J(ca) + ', NY ' + J(ny) + ' proven');
    }
  });
}

// ---------------------------------------------------------------------------------------------
// 20. where a deleaf crew shift was clocked in (Gianni 2026-10-30: "Is there any way to set the job based on their sign in
//     location?", "close enough that it's obvious which location they are at", then "ya build it"): ts_days.shifts[i].place
//     from the timesheet sync, the tag under the job, the Job vs place flag (C.placeLook's rules 1 to 9), the one-click
//     move that sends the Job pick's own change, Move all clear ones, the demo. Made-up jobs, ids, sites and days only.
// ---------------------------------------------------------------------------------------------
const PL = (site, how, at, other) => Object.assign({ site, how, at: at || 'in' }, other ? { other } : {});
const CJOBS = C.personJobs({ jobs: [JB('c-plain', 'Deleaf/Harvest', { primary: true }), JB('c-fil', 'Deleaf/Harvest - Filifera'), JB('c-sla', 'Deleaf/Harvest - Slane'),
  JB('c-imp', 'Deleaf/Harvest - Imperial'), JB('c-oly', 'Deleaf/Harvest - Olympic', { start: '2026-10-08' }), JB('c-pack', 'Distro Packager'), JB('c-cult', 'Cultivator')] });
const PJOBS = C.personJobs({ jobs: [JB('p-plain', 'Deleaf/Harvest', { primary: true }), JB('p-pack', 'Distro Packager')] });   // only the plain job and packing
const JT = { 'Deleaf/Harvest': 'c-plain', 'Deleaf/Harvest - Filifera': 'c-fil', 'Deleaf/Harvest - Slane': 'c-sla', 'Deleaf/Harvest - Imperial': 'c-imp', 'Deleaf/Harvest - Olympic': 'c-oly', 'Distro Packager': 'c-pack', 'Cultivator': 'c-cult' };
const PS = (title, place, o) => Object.assign(onJob(ED_S1, SJ(JT[title] || 'x-' + title, title)), place ? { place } : {}, o || {});
const LK = (title, place, jobs, o) => C.placeLook(PS(title, place), jobs === undefined ? CJOBS : jobs, Object.assign({ date: '2026-10-06' }, o || {}));
const kindTo = l => [l.kind, l.to && l.to.id];
check('a shift\'s place as the sync writes it: read strictly (site, how, at, other only; never a coordinate, an address or an id), and its words under the job', () => {
  eq([C.PLACE_SITES, C.PLACE_HOME, C.PLACE_JOB_PREFIX, C.PLACE_PLAIN_JOB, C.PLACE_PACK_JOB], [['Filifera', 'Slane', 'Imperial', 'Olympic'], 'Filifera', 'Deleaf/Harvest - ', 'Deleaf/Harvest', 'Distro Packager']);
  eq(C.shiftPlace(PL('Slane', 'named')), { site: 'Slane', how: 'named', at: 'in' });
  eq(C.shiftPlace(PL('Imperial', 'near', 'in', 'Olympic')), { site: 'Imperial', how: 'near', at: 'in', other: 'Olympic' });
  eq(C.shiftPlace({ site: 'Slane', how: 'named', at: 'out', other: 'Imperial' }), { site: 'Slane', how: 'named', at: 'out' }, 'other only with a clock-in site');
  eq(C.shiftPlace({ site: 'Slane', how: 'named', other: 'Slane' }), { site: 'Slane', how: 'named', at: 'in' }, 'the same site twice is no change of site');
  eq([C.shiftPlace(PL(null, 'elsewhere')), C.shiftPlace(PL(null, 'elsewhere', 'out')), C.shiftPlace(PL(null, 'none', 'out'))],
    [{ site: null, how: 'elsewhere', at: 'in' }, { site: null, how: 'elsewhere', at: 'out' }, { site: null, how: 'none', at: 'in' }]);
  eq(Object.keys(C.shiftPlace(Object.assign(PL('Slane', 'named'), { lat: 1, lng: 2, address: 'x', id: 'y', note: 'z', why: 'edited' }))).sort(), ['at', 'how', 'site'], 'anything else a writer put there is never read');
  for (const bad of [null, 'Slane', {}, PL('Slane', 'somewhere'), PL(null, 'named'), PL('', 'near'), PL('Slane', 'elsewhere'), PL('Slane', 'none'), PL('x'.repeat(41), 'named')])
    eq(C.shiftPlace(bad), null, J(bad));
  eq([PL('Slane', 'named'), PL('Imperial', 'near'), PL('Slane', 'named', 'out'), PL('Olympic', 'near', 'out'), PL(null, 'elsewhere'), PL(null, 'elsewhere', 'out'), PL(null, 'none'), PL('Imperial', 'near', 'in', 'Olympic'), PL('Filifera', 'named', 'in', 'Slane')].map(p => C.placeTag(C.shiftPlace(p))),
    ['At Slane', 'Near Imperial', 'Clocked out at Slane', 'Clocked out at Olympic', 'Clocked in elsewhere', 'Clocked out elsewhere', '', 'Near Imperial, out at Olympic', 'At Filifera, out at Slane']);
  eq([C.placeLook(ED_S1, CJOBS), C.placeLook(Object.assign({}, ED_S1, { place: { how: 'x' } }), CJOBS)], [null, null], 'no place (or one the page cannot read): nothing at all');
});
check('rules 1 to 4: the job the place says plainly (clear), packing at a grow site (check), nothing between packing and deleafing at 25th St', () => {
  const l1 = LK('Deleaf/Harvest', PL('Slane', 'named'));
  eq([kindTo(l1), l1.tag, l1.reason, l1.msg, l1.at], [['clear', 'c-sla'], 'At Slane', 'Clocked in at Slane', 'On Deleaf/Harvest but clocked in at Slane, so likely Deleaf/Harvest - Slane', 'in'], '1: plain at a site');
  eq(l1.to, { id: 'c-sla', title: 'Deleaf/Harvest - Slane' }, 'the job from the person\'s own jobs');
  const lo = LK('Deleaf/Harvest', PL('Slane', 'named', 'out'));
  eq([kindTo(lo), lo.tag, lo.reason, lo.at, C.placeInMoveAll({ look: lo, waiting: false }), C.placeMovable({ look: lo, waiting: false })], [['clear', 'c-sla'], 'Clocked out at Slane', 'Clocked out at Slane', 'out', false, true], '1 by its clock-out: a button, never in Move all');
  eq(kindTo(LK('Deleaf/Harvest', PL('Imperial', 'near'))), ['clear', 'c-imp'], '1: near a site Gusto has no location for');
  const l2 = LK('Deleaf/Harvest - Imperial', PL('Slane', 'named'));
  eq([kindTo(l2), l2.msg], [['clear', 'c-sla'], 'On Deleaf/Harvest - Imperial but clocked in at Slane, so likely Deleaf/Harvest - Slane'], '2: another site\'s deleaf job');
  eq([kindTo(LK('Deleaf/Harvest - Slane', PL('Slane', 'named'))), kindTo(LK('Deleaf/Harvest - Imperial', PL('Imperial', 'near'))), LK('Deleaf/Harvest - Slane', PL('Slane', 'named')).tag], [[null, null], [null, null], 'At Slane'], 'the job fits: the tag only');
  for (const site of ['Slane', 'Imperial', 'Olympic']) {
    const l3 = LK('Distro Packager', PL(site, site === 'Slane' ? 'named' : 'near'), CJOBS, { date: '2026-10-09' });
    eq([kindTo(l3), C.placeMovable({ look: l3, waiting: false }), C.placeInMoveAll({ look: l3, waiting: false })], [['check', JT['Deleaf/Harvest - ' + site]], true, false], '3: packing at ' + site + ': a button, never in Move all');
  }
  ok(/^On Distro Packager but clocked in at Slane, so maybe Deleaf\/Harvest - Slane \(packing there can be real\)$/.test(LK('Distro Packager', PL('Slane', 'named')).msg));
  eq(kindTo(LK('Deleaf/Harvest', PL('Filifera', 'named'))), ['clear', 'c-fil'], '4: plain at 25th St goes to its own deleaf job');
  const l4 = LK('Distro Packager', PL('Filifera', 'named'));
  eq([kindTo(l4), l4.tag, l4.msg], [[null, null], 'At Filifera', ''], '4: packing at 25th St: the place cannot tell packing from deleafing');
  eq(kindTo(LK('Deleaf/Harvest - Slane', PL('Filifera', 'named'))), ['clear', 'c-fil'], '2 at 25th St too');
  eq(kindTo(LK(' Deleaf/Harvest ', PL('Slane', 'named'))), ['clear', 'c-sla'], 'a title with spaces around it reads the same');
});
check('rules 5 to 9: a job they do not have (or not yet), two sites in one shift, nowhere known, a shift that cannot change now, any other job', () => {
  const l5 = LK('Deleaf/Harvest', PL('Slane', 'named'), PJOBS);
  eq([kindTo(l5), l5.msg, C.placeMovable({ look: l5, waiting: false })], [['needsJob', null], 'Clocked in at Slane, so it needs Deleaf/Harvest - Slane in Gusto, which is not one of their jobs yet', false], '5: no button');
  eq([kindTo(LK('Distro Packager', PL('Imperial', 'near'), PJOBS)), kindTo(LK('Deleaf/Harvest', PL('Filifera', 'named'), PJOBS)), kindTo(LK('Distro Packager', PL('Filifera', 'named'), PJOBS))],
    [['needsJob', null], ['needsJob', null], [null, null]], '5 where 3 or 4 would apply; packing at 25th St stays nothing');
  const lat = LK('Deleaf/Harvest', PL('Olympic', 'near'));
  eq([kindTo(lat), lat.starts, lat.msg], [['needsJob', null], '2026-10-08', 'Clocked in at Olympic, so likely Deleaf/Harvest - Olympic, but that job starts on Oct 8 in Gusto, after this day'], '5: a job that starts after the day (the server refuses it too)');
  eq(kindTo(LK('Deleaf/Harvest', PL('Olympic', 'near'), CJOBS, { date: '2026-10-08' })), ['clear', 'c-oly'], 'from its first day on, it can be moved to');
  const l6 = LK('Deleaf/Harvest - Imperial', PL('Imperial', 'near', 'in', 'Olympic'));
  eq([kindTo(l6), l6.tag, l6.msg, C.placeMovable({ look: l6, waiting: false })], [['changed', null], 'Near Imperial, out at Olympic', 'Clocked in at Imperial and out at Olympic, so check the job, or split the shift in Gusto', false], '6: no button');
  eq([kindTo(LK('Distro Packager', PL('Filifera', 'named', 'in', 'Slane'))), kindTo(LK('Deleaf/Harvest', PL('Slane', 'named', 'in', 'Imperial'), null))], [['changed', null], ['changed', null]], '6 whatever the deleaf or packing job, and before jobs load');
  for (const p of [PL(null, 'elsewhere'), PL(null, 'none')]) {
    const l7 = LK('Deleaf/Harvest', p);
    eq([kindTo(l7), l7.tag], [[null, null], p.how === 'elsewhere' ? 'Clocked in elsewhere' : ''], '7: ' + p.how);
  }
  const ro = LK('Deleaf/Harvest', PL('Slane', 'named'), CJOBS, { readonly: true });
  eq([kindTo(ro), ro.tag], [[null, null], 'At Slane'], '8: a shift the editor could not change now: the tag only');
  eq(kindTo(C.placeLook(Object.assign(PS('Deleaf/Harvest', PL('Slane', 'named')), { out: null }), CJOBS, { date: '2026-10-06' })), [null, null], '8: still running');
  eq(kindTo(C.placeLook(Object.assign(PS('Deleaf/Harvest', PL('Slane', 'named')), { hours_only: true }), CJOBS, { date: '2026-10-06' })), [null, null], 'hours entered');
  for (const t of ['Cultivator', 'Driver', 'Trimmer', ''])
    eq([kindTo(LK(t, PL('Slane', 'named'))), LK(t, PL('Slane', 'named')).tag], [[null, null], 'At Slane'], '9: ' + J(t) + ': the tag only');
  eq(kindTo(C.placeLook(Object.assign({}, ED_S1, { place: PL('Slane', 'named') }), CJOBS, { date: '2026-10-06' })), [null, null], 'a job not known yet: the tag only');
  eq(kindTo(LK('Deleaf/Harvest', PL('Slane', 'named'), null)), [null, null], "the person's jobs not loaded: nothing to suggest");
});
check("a day's looks by the editor's own rules: a shift being sent, just sent, split at midnight or on a day that cannot change gets the tag only; a waiting change keeps the flag but no button; a waiting job change to the place's job clears it", () => {
  const me = { email: 'boss@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N, who: me, open: true };
  const s1 = PS('Deleaf/Harvest', PL('Slane', 'named')), raw = edRow([s1]);
  const looks = C.placeLooks(raw, raw, [], CJOBS, ctx);
  eq(looks.map(x => [x.shift.id, kindTo(x.look), !!x.entry, x.waiting, C.placeMovable(x), C.placeInMoveAll(x)]), [['s1', ['clear', 'c-sla'], true, false, true, true]]);
  eq(C.placeLooks(raw, raw, [], CJOBS, Object.assign({}, ctx, { open: false })).map(x => [kindTo(x.look), x.look.tag]), [[[null, null], 'At Slane']], 'a day that cannot change here (outside the window, a processed pay period, someone who left)');
  eq(C.placeLooks(edRow([ED_S1]), edRow([ED_S1]), [], CJOBS, ctx), [], 'a day with no place: nothing');
  const send = ED({ id: 'ap', after: AFTER('07:00', '15:00'), times_status: 'applying' });
  eq(C.placeLooks(raw, OV(raw, [send]), [send], CJOBS, ctx).map(x => kindTo(x.look)), [[null, null]], 'being sent to Gusto right now');
  const wait = ED({ id: 'pw', after: AFTER('07:00', '15:00'), times_status: 'pending' }), wb = OV(raw, [wait]);
  const wl = C.placeLooks(raw, wb, [wait], CJOBS, ctx);
  eq(wl.map(x => [kindTo(x.look), x.waiting, C.placeMovable(x), x.look.tag]), [[['clear', 'c-sla'], true, false, 'At Slane']], 'a waiting change of its times: the place stays (the punches are Gusto\'s), the flag stays, the move goes through Edit');
  const moved = ED({ id: 'pj', before: C.shiftSnap(s1), after: Object.assign(C.shiftSnap(s1), { job: { id: 'c-sla', title: 'Deleaf/Harvest - Slane' } }), times_status: 'pending' });
  eq(C.placeLooks(raw, OV(raw, [moved]), [moved], CJOBS, ctx).map(x => [kindTo(x.look), x.look.tag]), [[[null, null], 'At Slane']], 'moved (waiting): the board shows the new job, which fits');
  const del = ED({ id: 'pd', action: 'delete', after: null, breaks_status: 'pending' });
  eq(C.placeLooks(raw, OV(raw, [del]), [del], CJOBS, ctx), [], 'waiting to be deleted: off the board');
  // split at midnight (a forgotten clock-out): neither part takes a job here
  const first = Object.assign(PS('Deleaf/Harvest', PL('Slane', 'named')), { id: 's9', out: '2026-10-06T23:59:59-07:00' }), day = edRow([first], { flags: [{ code: 'midnight_split', sev: 'warn', msg: C.MIDNIGHT_MSG.start }] });
  const nb = [{ id: 's9', in: '2026-10-07T00:00:00-07:00', out: '2026-10-07T08:06:00-07:00', date: '2026-10-07', breaks: [] }];
  eq(C.placeLooks(day, day, [], CJOBS, Object.assign({}, ctx, { neighbors: nb })).map(x => [kindTo(x.look), x.look.tag]), [[[null, null], 'At Slane']], 'split at midnight');
  // the board keeps the place on a shift a waiting change redraws (editedShift), and leaves it off one that never had one
  eq([OV(raw, [wait]).shifts[0].place, 'place' in C.editedShift(ED_S1, AFTER('07:30', '15:30'), C.TZ)], [PL('Slane', 'named'), false]);
});
check('rule 6 settled: a day already split where the person moved keeps the tag and loses the flag; anything less still asks', () => {
  const me = { email: 'boss@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N, who: me, open: true };
  const SH = (id, a, z, title, place) => Object.assign(onJob(ES(id, a, z, []), SJ(JT[title] || 'x-' + title, title)), place ? { place } : {});
  const day = (...sh) => edRow(sh), looks = r => C.placeLooks(r, r, [], CJOBS, ctx), kinds = r => looks(r).map(x => x.look.kind);
  const moved = day(SH('s1', '07:00', '12:00', 'Deleaf/Harvest - Imperial', PL('Imperial', 'near', 'in', 'Olympic')), SH('s2', '12:03', '15:30', 'Deleaf/Harvest - Olympic', PL('Olympic', 'near')));
  eq(kinds(moved), [null, null], 'next shift clocks in where this one clocked out');
  eq([looks(moved)[0].look.tag, looks(moved)[0].look.msg, C.placeFlag(looks(moved), C.TZ, true)], ['Near Imperial, out at Olympic', '', null], 'the tag stays, the flag goes');
  eq(kinds(day(SH('s1', '07:00', '12:00', 'Deleaf/Harvest - Olympic', PL('Olympic', 'near', 'in', 'Filifera')), SH('s2', '12:03', '15:30', 'Distro Packager', PL('Filifera', 'named')))), [null, null], 'on to packing at 25th St');
  eq(kinds(day(SH('s1', '07:00', '12:00', 'Distro Packager', PL('Filifera', 'named', 'in', 'Slane')), SH('s2', '12:30', '15:30', 'Deleaf/Harvest - Slane', PL('Slane', 'named')))), [null, null], 'packing, then deleaf at the next site');
  eq(kinds(day(SH('s1', '07:00', '15:30', 'Deleaf/Harvest - Imperial', PL('Imperial', 'near', 'in', 'Olympic')))), ['changed'], 'one shift across two sites still asks');
  eq(kinds(day(SH('s1', '07:00', '12:00', 'Deleaf/Harvest - Slane', PL('Imperial', 'near', 'in', 'Olympic')), SH('s2', '12:03', '15:30', 'Deleaf/Harvest - Olympic', PL('Olympic', 'near')))), ['changed', null], 'a job that fits neither end still asks');
  eq(kinds(day(SH('s1', '07:00', '12:00', 'Distro Packager', PL('Imperial', 'near', 'in', 'Slane')), SH('s2', '12:03', '15:30', 'Deleaf/Harvest - Slane', PL('Slane', 'named')))), ['changed', null], 'packing at a grow site still asks');
  eq(kinds(day(SH('s1', '07:00', '12:00', 'Deleaf/Harvest - Imperial', PL('Imperial', 'near', 'in', 'Olympic')), SH('s2', '12:03', '15:30', 'Deleaf/Harvest - Slane', PL('Slane', 'named')))), ['changed', null], 'the next shift somewhere else still asks');
  eq(kinds(day(SH('s1', '07:00', '12:00', 'Deleaf/Harvest - Imperial', PL('Imperial', 'near', 'in', 'Olympic')), SH('s2', '12:03', '15:30', 'Deleaf/Harvest - Olympic'))), ['changed'], 'a next shift with no place still asks');
  eq(kinds(day(SH('s1', '07:00', '12:00', 'Deleaf/Harvest - Olympic', PL('Olympic', 'near')), SH('s2', '12:03', '15:30', 'Deleaf/Harvest - Imperial', PL('Imperial', 'near', 'in', 'Olympic')))), [null, 'changed'], 'only a later shift counts, never an earlier one');
});
check('late pay: a day whose Gusto note says "LATE PAY for m/d/yyyy" shows in red with the day the hours are for', () => {
  eq([C.latePayDate('LATE PAY for 10/19/2026 (Oct 10-23 pay period): worked at Portal'), C.latePayDate('late pay for 1/5/2027'), C.latePayDate('LATE PAY for 13/40/2026'), C.latePayDate('paid late'), C.latePayDate(null)],
    ['2026-10-19', '2027-01-05', null, null, null]);
  const r = edRow([Object.assign({}, ED_S1, { notes: [{ text: 'LATE PAY for 10/23/2026 (Oct 10-23 pay period): worked 2:30 PM to 6:00 PM', app: true, kind: 'edit', by: 'boss@wizardtrees.com' }] })]);
  eq([C.latePayDates(r, []), C.latePayDates(edRow([ED_S1]), [{ note: 'LATE PAY for 10/19/2026: worked at Portal' }]), C.latePayDates(edRow([ED_S1]), [{ note: 'LATE PAY for 10/19/2026', cancelled_at: '2026-11-07T00:00:00Z' }]), C.latePayDates(edRow([ED_S1]), [])],
    [['2026-10-23'], ['2026-10-19'], [], []], 'from a Gusto note, or from a change made here that still stands');
  const app = block('ts-app');
  ok(/<tr class="r\$\{C\.hasWarn\(r\) \? ' flagged' : ''\}\$\{lateCls\(r\)\}"><td class="c-emp">/.test(app) && /<tr class="r\$\{C\.hasWarn\(r\) \? ' flagged' : ''\}\$\{lateCls\(r\)\}"><td class="c-date">/.test(app), 'both tables mark the row');
  ok(/<details class="pc\$\{C\.hasWarn\(r\) \? ' flagged' : ''\}\$\{lateCls\(r\)\}"/.test(app) && /<details class="dl\$\{C\.hasWarn\(r\) \? ' flagged' : ''\}\$\{lateCls\(r\)\}"/.test(app), 'and both phone cards');
  ok(/Late pay · for \$\{days\}/.test(app) && /const lp = latePill\(r\);/.test(appFn('flagPills')) && /lp = latePill\(r\)/.test(app), 'the pill names the day, on the board and on the cards');
  ok(/\.ts tr\.latepay td\{background:color-mix\(in srgb,var\(--red\) 12%,var\(--panel\)\)\}/.test(src), 'an opaque red: the first cell is sticky on narrower windows');
});
check('the Edit panel shows each break\'s length and the shift\'s total, as typed', () => {
  const B = (startT, endT, kind) => ({ startT, endT, kind });
  eq([C.breakLenText(B('10:02', '10:12')), C.breakLenText(B('12:08', '13:08')), C.breakLenText(B('', '13:08')), C.breakLenText(B('12:08', '')), C.breakLenText(B('13:08', '12:08')), C.breakLenText(B('12:08', '12:08'))], ['10 min', '60 min', '', '', '', '']);
  eq(C.breaksTotalText([B('10:02', '10:12', 'rest'), B('12:08', '13:08', 'meal'), B('15:02', '15:12', 'rest')]), 'Total 80 min (20 paid, 60 unpaid)');
  eq([C.breaksTotalText([B('12:00', '12:30', 'meal')]), C.breaksTotalText([B('10:00', '10:15', 'rest')]), C.breaksTotalText([]), C.breaksTotalText([B('', '', 'rest')])], ['Total 30 min unpaid', 'Total 15 min paid', '', '']);
  eq(C.breaksTotalText([B('10:00', '10:15', 'rest'), B('12:00', '', 'meal')]), 'Total 15 min paid', 'a break still being typed does not count yet');
  ok(/data-blen="\$\{en\.key \+ ':' \+ j\}"/.test(block('ts-app')) && /data-btot="\$\{en\.key\}"/.test(block('ts-app')), 'each row and the shift carry their own place');
  ok(/\[data-blen="' \+ en\.key \+ ':' \+ j \+ '"\]/.test(block('ts-app')) && /\[data-btot="' \+ en\.key \+ '"\]/.test(block('ts-app')), 'and both update as the times are typed');
  ok(/\.ed-blen\{grid-column:1\/-1/.test(src), 'on a phone the length takes its own line, so Type and Remove stay side by side');
});
check('the Job vs place flag: one warning for the day, counted like any other (totals, the row stripe, Flagged only, CSV), naming each shift on a day with more than one', () => {
  const me = { email: 'boss@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N, who: me, open: true };
  const raw = edRow([PS('Deleaf/Harvest', PL('Slane', 'named'))]);
  const f = C.placeFlag(C.placeLooks(raw, raw, [], CJOBS, ctx), C.TZ, false);
  eq(f, { code: 'job_place', sev: 'warn', msg: 'On Deleaf/Harvest but clocked in at Slane, so likely Deleaf/Harvest - Slane' });
  eq([C.flagLabel(f), C.flagSev(f), C.flagMsg(f), C.FLAGS.job_place.label], ['Job vs place', 'warn', f.msg, 'Job vs place']);
  const s2 = Object.assign(PS('Distro Packager', PL('Imperial', 'near')), ES('s2', '16:00', '18:00'), { job: SJ('c-pack', 'Distro Packager'), place: PL('Imperial', 'near') });
  const two = edRow([PS('Deleaf/Harvest - Slane', PL('Slane', 'named')), s2]);
  eq(C.placeFlag(C.placeLooks(two, two, [], CJOBS, ctx), C.TZ, true).msg, '4:00 PM shift: On Distro Packager but clocked in at Imperial, so maybe Deleaf/Harvest - Imperial (packing there can be real)', 'only the shift that is off, by its start');
  eq(C.placeFlag(C.placeLooks(edRow([PS('Deleaf/Harvest - Slane', PL('Slane', 'named'))]), null, [], CJOBS, ctx), C.TZ, false), null, 'every job fits: no flag');
  const flagged = Object.assign({}, raw, { flags: [f] });
  ok(C.hasWarn(flagged) && C.totals([flagged]).warn === 1 && C.filterRows([flagged, raw], { flaggedOnly: true }).length === 1, 'it counts, and Flagged only finds it');
  ok(/<span class="flag warn" title="On Deleaf\/Harvest but clocked in at Slane, so likely Deleaf\/Harvest - Slane" tabindex="0">Job vs place<\/span>/.test(C.flagsHtml(flagged.flags, 'CA').html), 'a pill like the others');
  ok(C.buildCsv([flagged]).includes('On Deleaf/Harvest but clocked in at Slane, so likely Deleaf/Harvest - Slane'), 'and in the CSV Flags column (its message, like every flag there)');
});
check('the one-click move sends exactly what the Job pick in the editor sends (Save\'s own op), with the reason "Clocked in at <site>"; the server rules take it as a job change; Save\'s words say it waits while job changes are held', () => {
  const me = { email: 'boss@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N };
  const s2 = onJob(ES('s2', '16:00', '18:00'), SJ('c-pack', 'Distro Packager'));
  const raw = edRow([PS('Deleaf/Harvest', PL('Slane', 'named')), s2]);
  const x = C.placeLooks(raw, raw, [], CJOBS, Object.assign({ who: me, open: true }, ctx))[0];
  const mv = C.placeMoveOp(raw, raw, [], me, ctx, 's1', x.look.to);
  // the editor: open the day, pick the job (onEditorInput: en.job, en.jobTitle), Save (editPlan)
  const en = C.editorEntries(raw, raw, [], me, ctx), j = CJOBS.find(y => y.id === x.look.to.id);
  en[0].job = j.id; en[0].jobTitle = j.title;
  const save = C.editPlan(raw, en, { now: NOW_N });
  eq(mv, { op: save.ops[0] }, 'the same op');
  eq([mv.op.type, mv.op.action, mv.op.shift_id, mv.op.after.job, mv.op.after.in, mv.op.after.out, mv.op.after.breaks.length, mv.op.expect], ['submit', 'update', 's1', { id: 'c-sla', title: 'Deleaf/Harvest - Slane' }, ED_S1.in, ED_S1.out, 2, []], 'its times and breaks as Gusto has them, only the job moves');
  ok(!C.reasonProblem(x.look.reason), 'the reason passes the server\'s check');
  const sub = C.submitEdit([], raw, { shift_id: 's1', action: 'update', after: mv.op.after, note: x.look.reason, expect: mv.op.expect }, { email: me.email, now: NOW_N, id: 'pm1', jobs: CJOBS });
  ok(sub.ok, sub.error);
  eq([sub.edit.note, sub.edit.times_status, sub.edit.breaks_status, C.jobChange(sub.edit).to, C.describeEdit(sub.edit, C.TZ)], ['Clocked in at Slane', 'pending', 'none', { id: 'c-sla', title: 'Deleaf/Harvest - Slane' }, ['Job Deleaf/Harvest → Deleaf/Harvest - Slane']]);
  C.setJobHeld(() => true);
  try { eq(C.saveMessage([{ op: mv.op, edit: sub.edit }], 'at noon today'), 'Saved. It waits for the first job run Gianni watches, then goes to Gusto.', 'held (CA:job not proven yet): the editor\'s words'); }
  finally { C.setJobHeld(null); }
  eq(C.saveMessage([{ op: mv.op, edit: sub.edit }], 'at noon today'), 'Saved. It goes to Gusto at noon today and shows as Pending until then.', 'once proven');
  // the board then shows it moved, and the flag is gone
  const after = OV(raw, [sub.edit]);
  eq(C.placeFlag(C.placeLooks(raw, after, [sub.edit], CJOBS, Object.assign({ who: me, open: true }, ctx)), C.TZ, true), null);
  eq(C.placeMoveOp(raw, after, [sub.edit], me, ctx, 's1', x.look.to).error, 'Nothing to move: the shift is on that job already.');
  // never on a shift the editor shows read-only, or one that is gone
  const send = ED({ id: 'ap', after: AFTER('07:00', '15:00'), times_status: 'applying' });
  eq(C.placeMoveOp(raw, OV(raw, [send]), [send], me, ctx, 's1', x.look.to).error, 'That shift cannot be changed here now. Open Edit to see why.');
  eq(C.placeMoveOp(raw, raw, [], me, ctx, 'nope', x.look.to).error, 'That shift is no longer on this day.');
  // Gusto refuses a shift over another: the editor's overlap check stands (the person's shift the day after, as the board shows it)
  const late = edRow([Object.assign(PS('Deleaf/Harvest', PL('Slane', 'named')), { in: EP('16:00'), out: '2026-10-07T01:00:00-07:00', span_min: 540, worked_min: 540, breaks: [] })]);
  ok(/overlaps/.test(C.placeMoveOp(late, late, [], me, Object.assign({ around: [{ id: 'n1', in: '2026-10-07T00:30:00-07:00', out: '2026-10-07T06:00:00-07:00', date: '2026-10-07' }] }, ctx), 's1', x.look.to).error || ''), 'an overlap is refused as Save refuses it');
});
// The page's place functions, run as written with stand-ins
function placePage(o) {
  const code = [appFn('placeMoves'), appFn('placeParts'), 'return { placeMoves, placeParts };'].join('\n');
  return new Function('C', 'S', 'placeIdx', 'canEditRow', 'jobPick', code)(C, { rows: o.rows }, o.idx, o.canEdit || (() => true), o.jobPick || (() => CJOBS));
}
check('page: the tag under each job (By Day, By Employee, phone cards, the editor), the move for whoever may pick jobs today, Move all only for the clear ones by their clock-in, after a yes, one at a time', () => {
  const app = block('ts-app'), me = { email: 'boss@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N, who: me, open: true };
  const raw = edRow([PS('Deleaf/Harvest', PL('Slane', 'named')), Object.assign(onJob(ES('s2', '16:00', '18:00'), SJ('c-imp', 'Deleaf/Harvest - Imperial')), { place: PL('Imperial', 'near') })]);
  const looks = C.placeLooks(raw, raw, [], CJOBS, ctx), idx = new Map([[raw.id, looks]]), rows = new Map([[raw.id, raw]]);
  const P = placePage({ rows, idx });
  eq(P.placeMoves(raw).map(x => x.shift.id), ['s1'], 'only the shift that is off');
  eq(P.placeParts(raw).map(x => x && x.look.tag), ['At Slane', 'Near Imperial'], 'a look per shift in the row\'s order');
  eq([placePage({ rows, idx, jobPick: () => null }).placeMoves(raw), placePage({ rows, idx, canEdit: () => false }).placeMoves(raw)], [[], []], 'no Job pick (a manager before EDIT_PROVEN.job), or a day that cannot change: no button, the flag stays');
  ok(/function placeMoves\(r\) \{[\s\S]*?!canEditRow\(raw\) \|\| !jobPick\(raw, false\)\) return \[\];\s*return looks\.filter\(C\.placeMovable\);/.test(appFn('placeMoves')), 'placeMoves: canEditRow and the Job pick (mayJob: admins and full viewers until EDIT_PROVEN.job)');
  ok(/C\.placeLooks\(raw, board \|\| raw, editsFor\(raw\.id\), jobsFor\(raw\), \{ today: rowToday\(raw\), now: Date\.now\(\), neighbors: rawNeighbors\(raw\), who: actor\(\), open: placeDayOpen\(raw\), dismissals: dismissalsFor\(raw\.id\) \}\)/.test(appFn('placeLooksFor')), 'the editor\'s own rules');
  ok(/C\.canEditForRun\(raw\.work_date, C\.rowTz\(raw\), Date\.now\(\)\) && !periodClosed\(raw\) && !C\.leftDay\(raw, S\.people\)/.test(appFn('placeDayOpen')), 'a day open by the editor\'s day rules, whoever looks: the window, a pay period not processed, someone still on the roster');
  const wp = appFn('withPlaces');
  ok(/C\.placeFlag\(looks, C\.rowTz\(r\), r\.shifts\.filter\(s => !s\.hours_only\)\.length > 1\)/.test(wp) && /flags: \(r\.flags \|\| \[\]\)\.concat\(\[f\]\)/.test(wp) && /placeIdx = idx;/.test(wp), 'withPlaces adds the flag to the board\'s copy of the day');
  // the move: the day again, the stamp, the look again, the editor's op, the same call as Save, the editor's words
  const pm = appFn('placeMove');
  for (const [re, what] of [[/const fresh = await refreshDay\(k\);/, 'the day read again'], [/C\.dayStamp\(raw, editsFor\(k\)\) !== stamp\) return \{ error: 'This day changed since the board showed it\. Check it again\.' \}/, 'nothing goes if it changed'],
    [/x\.look\.to\.id !== to \|\| !jobPick\(raw, false\)\) return/, 'the place looked at again'], [/C\.placeMoveOp\(raw, board, editsFor\(k\), actor\(\), \{ today: rowToday\(raw\), now: Date\.now\(\), neighbors: rawNeighbors\(raw\), around: neighborShifts\(raw\) \}, sid, x\.look\.to\)/, 'the editor\'s op'],
    [/C\.reasonProblem\(x\.look\.reason\)/, 'the reason checked like Save'], [/await runEditOp\(raw, plan\.op, x\.look\.reason\)/, 'sent like Save, with the reason'], [/if \(!DEMO\) await fetchEdits\(raw\.work_date, raw\.work_date\);/, 'then read back']])
    ok(re.test(pm), what);
  ok(/toast\(res\.error \? "Couldn't move it: " \+ res\.error : C\.saveMessage\(\[\{ op: res\.op, edit: res\.edit \}\], C\.nextEditRun\(Date\.now\(\), C\.rowTz\(res\.raw\)\)\)\);/.test(appFn('placeMoveOne')), "Save's words (held: it waits for the first job run Gianni watches)");
  ok(/if \(C\.placeInMoveAll\(x\)\)/.test(appFn('placeAllItems')) && /for \(const x of placeMoves\(r\)\)/.test(appFn('placeAllItems')), 'Move all: the clear ones by their clock-in, of the moves this sign-in may send');
  ok(/PM\.items = placeAllItems\(shownRows\(baseRows\(\)\)\); PM\.open = PM\.items\.length > 0;/.test(appFn('placeAllOpen')), 'the rows on screen, listed first');
  // one at a time, each through placeMove as Move all (what goes, and what it refuses once the day changed): run below
  for (const [act, fn] of [['place-move', /askPlace\('move', d\.k, d\.s, d\.to, el\)/], ['place-all', /placeAllOpen\(\)/], ['place-all-yes', /placeAllRun\(\)/], ['place-all-no', /if \(!PM\.running\) \{ PM\.open = false;/], ['place-all-done', /PM\.done = null/]])
    ok(new RegExp("case '" + act + "': " + fn.source).test(app), act);
  ok(/renderPlaceBar\(rows\);/.test(appFn('render')) && /<div class="pmall no-print" id="placeBar" role="region" aria-label="Job vs place" hidden><\/div>/.test(markup), 'the bar above the board, never printed');
  const rb = appFn('renderPlaceBar');
  ok(/Move all clear ones \(\$\{n\}\)/.test(rb) && /data-act="place-all-yes"/.test(rb) && /data-act="place-all-no"/.test(rb) && /'Moved ' \+ d\.ok \+ ' of ' \+ d\.items\.length/.test(rb) && /Not moved: \$\{it\.res\.error\}/.test(rb), 'it lists what it moves, asks, and says what happened');
  // the tags
  ok(/plj\(i\)/.test(appFn('dayRowOf')) && /inOutCells\(r, job && jp \? pp : null\)/.test(appFn('dayRowOf')) && /<div class="pl-sp" aria-hidden="true">&nbsp;<\/div>/.test(appFn('inOutCells')), 'By Day: a line under the job, a blank line under its times');
  ok(/<span class="dj pl"/.test(appFn('empRow')), 'By Employee: under the date');
  ok(/<span class="tpl">\$\{p\.job \? '·\\u00a0' : ''\}\$\{tagWords\(pp\[i\]\.look\.tag\)\}<\/span>/.test(appFn('timesLine')), 'phones: after the job, a short tag kept whole');
  ok(/<span class="ed-pl">\$\{pl\.look\.tag\}<\/span>/.test(appFn('entryHtml')) && /<p class="ed-plh">\$\{pl\.look\.msg\}\.<\/p>/.test(appFn('entryHtml')), 'the editor: the tag in the header, what the place says under the Job pick');
  ok(/moveBtns\(r, 'xs pmove'\)/.test(appFn('flagsCell')) && /moveBtns\(r, 'pmove'\)/.test(appFn('detailBody')), 'the button under the flags (desktop) and beside Edit in a card (phone)');
  ok(/data-act="place-move" data-k="\$\{r\.id\}" data-s="\$\{String\(x\.shift\.id\)\}" data-to="\$\{x\.look\.to\.id\}"/.test(appFn('moveBtns')) && /const moveLabel = x => 'Move to ' \+ C\.jobLabel\(x\.look\.to\.title\);/.test(app), '"Move to Deleaf/Harvest - <site>"');
  // 375 px: the phone block hides the blank twins, the bar's buttons are tap-sized
  const phone = src.match(new RegExp(PHONE_CSS.replace(/[()]/g, '\\$&') + '\\{([\\s\\S]*?)\\n  \\}\\n'))[1];
  ok(/\.ts td\.io > div\.pl-sp\{display:none\}/.test(phone) && /\.pm-act \.btn\{min-height:44px;/.test(phone) && /\.pd-act \.btn\.pmove\{min-height:44px\}/.test(phone), 'the phone block');
  ok(/\.btn\.pmove\{white-space:normal;/.test(src) && /\.pm-list\{[^}]*overflow-wrap:anywhere\}/.test(src), 'long job names wrap, never widen the page');
  ok(!/latitude|longitude|\blat:|\blng:|radiusM/.test(src), 'no coordinates or circle anywhere in the page');
});
// The one-click move and Move all clear ones as the page runs them (placeMoves, placeMove, placeAllItems, placeAllOpen,
// placeAllRun), with stand-ins for the server: o.S.rows the days as read, o.idx the board's looks, o.rows() the rows on
// screen, o.sent what went to ts_edits (via runEditOp), o.toasts what the page said. o.refresh: the fresh read (refreshDay).
function placeRunPage(o) {
  const app = block('ts-app'), line = re => { const m = app.match(re); if (!m) throw new Error('not in the page: ' + re); return m[0]; };
  const code = [line(/\n  const shiftJobId = [^\n]*\n/), line(/\n  const PM = \{[^\n]*\n/), ...['placeMoves', 'placeMove', 'placeAllItems', 'placeAllOpen', 'placeAllRun'].map(appFn),
    'return { placeMove, placeAllOpen, placeAllRun, PM };'].join('\n');
  const env = { C, S: o.S, placeIdx: o.idx, DEMO: true, canEditRow: () => true, noEditMsg: () => 'That day cannot change.', editsFor: () => [],
    refreshDay: async k => { if (o.refresh) o.refresh(k); return { ok: true }; }, boardRow: r => r, jobPick: () => CJOBS, actor: () => o.me,
    rowToday: () => '2026-10-07', rawNeighbors: () => [], neighborShifts: () => [],
    placeLooksFor: (raw, board) => C.placeLooks(raw, board, [], CJOBS, { today: '2026-10-07', now: NOW_N, neighbors: [], who: o.me, open: true, dismissals: o.dismissals || [] }),
    runEditOp: async (raw, op, note) => {
      const s = raw.shifts.find(y => String(y.id) === String(op.shift_id));
      o.sent.push({ day: raw.id, from: s && s.job ? s.job.id : null, to: op.after.job.id, note });
      return { edit: { id: 'm' + o.sent.length, times_status: 'pending', breaks_status: 'none', after: op.after, before: op.expect } };
    },
    fetchEdits: async () => true, errText: e => String((e && e.message) || e), render: () => {}, toast: m => o.toasts.push(m), regionDef: () => ({ tz: C.TZ }),
    shownRows: r => r, baseRows: () => o.rows() };
  return new Function(...Object.keys(env), code)(...Object.values(env));
}
await acheck('Move all sends only what its list said: a listed shift since put on Distro Packager (a check) or left with only its clock-out place is refused, the single button still sends both, and a day that changed during the send is refused (2026-10-30 review)', async () => {
  const me = { email: 'boss@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N, who: me, open: true };
  const day = (n, title, place) => edRow([PS(title, place)], { id: 'filifera:e' + n + ':2026-10-06', employee_uuid: 'e' + n, employee_name: 'Test Crew ' + n });
  // the board the person saw: four plain Deleaf/Harvest shifts clocked in at Slane, all clear by their clock-in
  const listed = [1, 2, 3, 4].map(n => day(n, 'Deleaf/Harvest', PL('Slane', 'named')));
  const S = { rows: new Map(listed.map(r => [r.id, r])) }, idx = new Map(listed.map(r => [r.id, C.placeLooks(r, r, [], CJOBS, ctx)]));
  const sent = [], toasts = [];
  let refresh = null;
  const P = placeRunPage({ S, idx, me, sent, toasts, rows: () => listed, refresh: k => refresh && refresh(k) });
  P.placeAllOpen();
  eq(P.PM.items.map(it => [it.k, it.fromId, it.to, it.reason]), listed.map(r => [r.id, 'c-plain', 'c-sla', 'Clocked in at Slane']), 'the list, with the job each was on');
  ok(P.PM.open, 'it asks first');
  // before the yes, the days change under the list (a reload after 10 minutes reads them again; PM.items stay)
  const toPack = day(1, 'Distro Packager', PL('Slane', 'named')), toOut = day(2, 'Deleaf/Harvest', PL('Slane', 'named', 'out')), during = day(4, 'Distro Packager', PL('Slane', 'named'));
  for (const r of [toPack, toOut]) S.rows.set(r.id, r);
  eq([toPack, toOut].map(r => { const x = C.placeLooks(r, r, [], CJOBS, ctx)[0]; return [x.look.kind, x.look.at, C.placeMovable(x), C.placeInMoveAll(x)]; }), [['check', 'in', true, false], ['clear', 'out', true, false]], 'what each is now');
  // and day 4 changes while Move all reads it again
  refresh = k => { if (k === during.id) S.rows.set(k, during); };
  await P.placeAllRun();
  const CH = 'This shift changed since the list was made. Check it again.';
  eq(listed.map((r, i) => P.PM.done.items[i].res.error || 'sent'), [CH, CH, 'sent', 'This day changed since the board showed it. Check it again.'], 'what Move all did with each');
  eq(sent, [{ day: listed[2].id, from: 'c-plain', to: 'c-sla', note: 'Clocked in at Slane' }], 'only the one still as listed went');
  eq([P.PM.done.ok, P.PM.running, P.PM.open, P.PM.items.length], [1, false, false, 0], 'then it says what happened');
  eq(toasts, ['Moved 1 of 4. The ones not moved say why.'], 'the toast');
  // the single button is not Move all: it offers a check and a clock-out move, so it sends them, with their own reasons
  refresh = null; sent.length = 0;
  const one = [await P.placeMove(toPack.id, 's1', 'c-sla'), await P.placeMove(toOut.id, 's1', 'c-sla')];
  eq(one.map(r => r.error || 'sent'), ['sent', 'sent'], 'the button');
  eq(sent, [{ day: toPack.id, from: 'c-pack', to: 'c-sla', note: 'Clocked in at Slane' }, { day: toOut.id, from: 'c-plain', to: 'c-sla', note: 'Clocked out at Slane' }], 'what the button sent');
  // Move all asked for by its options with the listed job but now off it, or a reason not the listed one: refused, nothing sent
  sent.length = 0;
  const still = listed[2];
  eq([await P.placeMove(still.id, 's1', 'c-sla', { all: true, from: 'c-pack', reason: 'Clocked in at Slane' }), await P.placeMove(still.id, 's1', 'c-sla', { all: true, from: 'c-plain', reason: 'Clocked out at Slane' })].map(r => r.error), [CH, CH], 'the listed job and reason are checked');
  eq(sent, [], 'nothing went');
});
// the packing site (2026-11-03, Gianni: "we have a second packaging location ... just want to make sure that if a recommended
// job change is offered that it take this into account"): Union Pacific, where only packing happens (C.placeLook rule 10)
const UPP = (at, other) => PL('Union Pacific', 'near', at, other);
check('rule 10 (2026-11-03): at Union Pacific, the packing site, Distro Packager fits; a deleaf job (plain or any site\'s) is a check to the person\'s own Distro Packager; changed sites either way (but Distro Packager between 25th St and Union Pacific fits both ends); Distro Packager at a grow keeps rule 3', () => {
  eq([C.PLACE_SITES, C.PLACE_PACK_SITES, C.PLACE_ALL_SITES], [['Filifera', 'Slane', 'Imperial', 'Olympic'], ['Union Pacific'], ['Filifera', 'Slane', 'Imperial', 'Olympic', 'Union Pacific']]);
  // the place as the sync writes it, and its words
  eq(C.shiftPlace(UPP()), { site: 'Union Pacific', how: 'near', at: 'in' });
  eq([UPP(), UPP('out'), PL('Union Pacific', 'named'), UPP('in', 'Olympic'), PL('Slane', 'named', 'in', 'Union Pacific')].map(p => C.placeTag(C.shiftPlace(p))),
    ['Near Union Pacific', 'Clocked out at Union Pacific', 'At Union Pacific', 'Near Union Pacific, out at Olympic', 'At Slane, out at Union Pacific']);
  // Distro Packager there: it fits, the tag only, no flag
  const fit = LK('Distro Packager', UPP());
  eq([kindTo(fit), fit.tag, fit.msg], [[null, null], 'Near Union Pacific', '']);
  eq(C.placeFlag([{ shift: PS('Distro Packager', UPP()), look: fit }], C.TZ, false), null, 'no flag');
  // a deleaf job there, plain or any site's (Union Pacific's own and one the page does not know too): Distro Packager
  for (const t of ['Deleaf/Harvest', 'Deleaf/Harvest - Filifera', 'Deleaf/Harvest - Slane', 'Deleaf/Harvest - Imperial', 'Deleaf/Harvest - Olympic', 'Deleaf/Harvest - Union Pacific', 'Deleaf/Harvest - Vernon']) {
    const l = LK(t, UPP());
    eq([kindTo(l), l.to && l.to.title, l.reason, l.msg, l.tag, l.at, C.placeMovable({ look: l, waiting: false }), C.placeInMoveAll({ look: l, waiting: false })],
      [['check', 'c-pack'], 'Distro Packager', 'Clocked in at Union Pacific', 'On ' + t + ' but clocked in at Union Pacific, a packing site, so likely Distro Packager', 'Near Union Pacific', 'in', true, false], t + ': a button, never in Move all');
  }
  eq(kindTo(LK('Deleaf/Harvest', PL('Union Pacific', 'named'))), ['check', 'c-pack'], 'the same once Gusto names it (an approved location)');
  eq(kindTo(LK(' Deleaf/Harvest ', UPP())), ['check', 'c-pack'], 'a title with spaces around it reads the same');
  // by its clock-out: a button, never in Move all, with its own reason
  const lo = LK('Deleaf/Harvest - Imperial', UPP('out'));
  eq([kindTo(lo), lo.tag, lo.reason, lo.msg, C.placeMovable({ look: lo, waiting: false }), C.placeInMoveAll({ look: lo, waiting: false })],
    [['check', 'c-pack'], 'Clocked out at Union Pacific', 'Clocked out at Union Pacific', 'On Deleaf/Harvest - Imperial but clocked out at Union Pacific, a packing site, so likely Distro Packager', true, false]);
  // a "Deleaf/Harvest - Union Pacific" job is never what the board suggests, even to someone who holds it
  const UJOBS = C.personJobs({ jobs: [JB('u-plain', 'Deleaf/Harvest', { primary: true }), JB('u-up', 'Deleaf/Harvest - Union Pacific'), JB('u-sla', 'Deleaf/Harvest - Slane'), JB('u-pack', 'Distro Packager')] });
  eq(kindTo(LK('Deleaf/Harvest', UPP(), UJOBS)), ['check', 'u-pack'], 'at Union Pacific: Distro Packager, never that job');
  eq(kindTo(LK('Deleaf/Harvest - Union Pacific', UPP(), UJOBS)), ['check', 'u-pack'], 'on that job there: Distro Packager too');
  eq(kindTo(LK('Deleaf/Harvest - Union Pacific', PL('Slane', 'named'), UJOBS)), ['clear', 'u-sla'], 'on it at a grow: that grow\'s deleaf job (rule 2)');
  for (const site of C.PLACE_SITES) for (const t of ['Deleaf/Harvest', 'Distro Packager', 'Deleaf/Harvest - Union Pacific']) {
    const l = LK(t, PL(site, 'named'), UJOBS);
    ok(!l.to || l.to.id !== 'u-up', site + ' ' + t + ': never Deleaf/Harvest - Union Pacific');
  }
  // no Distro Packager job: it needs one in Gusto (no button); one that starts after the day: the same, with its date (5)
  const nj = LK('Deleaf/Harvest', UPP(), C.personJobs({ jobs: [JB('n-plain', 'Deleaf/Harvest', { primary: true }), JB('n-sla', 'Deleaf/Harvest - Slane')] }));
  eq([kindTo(nj), nj.msg, C.placeMovable({ look: nj, waiting: false })], [['needsJob', null], 'Clocked in at Union Pacific, a packing site, so it needs Distro Packager in Gusto, which is not one of their jobs yet', false]);
  eq(kindTo(LK('Deleaf/Harvest', UPP(), PJOBS)), ['check', 'p-pack'], 'someone with only the plain job and packing: their Distro Packager');
  const LJOBS = C.personJobs({ jobs: [JB('l-sla', 'Deleaf/Harvest - Slane', { primary: true }), JB('l-pack', 'Distro Packager', { start: '2026-10-08' })] });
  const late = LK('Deleaf/Harvest - Slane', UPP(), LJOBS);
  eq([kindTo(late), late.starts, late.msg], [['needsJob', null], '2026-10-08', 'Clocked in at Union Pacific, a packing site, so likely Distro Packager, but that job starts on Oct 8 in Gusto, after this day']);
  eq(kindTo(LK('Deleaf/Harvest - Slane', UPP(), LJOBS, { date: '2026-10-08' })), ['check', 'l-pack'], 'from its first day on, it can be moved to');
  // clocked in there and out at a grow, or the reverse: changed sites, check the job, no button (6), whatever the job; but
  // Distro Packager between 25th St and Union Pacific (review 2026-11-03): packing happens at both ends, so the tag only
  for (const [p, msg] of [[UPP('in', 'Olympic'), 'Clocked in at Union Pacific and out at Olympic'], [UPP('in', 'Filifera'), 'Clocked in at Union Pacific and out at Filifera'],
    [PL('Slane', 'named', 'in', 'Union Pacific'), 'Clocked in at Slane and out at Union Pacific'], [PL('Imperial', 'near', 'in', 'Union Pacific'), 'Clocked in at Imperial and out at Union Pacific'],
    [PL('Filifera', 'named', 'in', 'Union Pacific'), 'Clocked in at Filifera and out at Union Pacific']])
    for (const t of ['Deleaf/Harvest', 'Deleaf/Harvest - Slane', 'Deleaf/Harvest - Filifera', 'Distro Packager']) {
      if (t === 'Distro Packager' && [p.site, p.other].includes('Filifera')) continue;
      const l = LK(t, p);
      eq([kindTo(l), l.msg, C.placeMovable({ look: l, waiting: false })], [['changed', null], msg + ', so check the job, or split the shift in Gusto', false], t + ' ' + J(p));
    }
  for (const [p, tag] of [[UPP('in', 'Filifera'), 'Near Union Pacific, out at Filifera'], [PL('Filifera', 'named', 'in', 'Union Pacific'), 'At Filifera, out at Union Pacific'],
    [PL('Union Pacific', 'named', 'in', 'Filifera'), 'At Union Pacific, out at Filifera']]) {
    const l = LK('Distro Packager', p), x = { shift: PS('Distro Packager', p), look: l, waiting: false };
    eq([kindTo(l), l.tag, l.msg, C.placeMovable(x), C.placeInMoveAll(x), C.placeFlag([x], C.TZ, false)], [[null, null], tag, '', false, false, null], 'Distro Packager ' + J(p) + ': fits both ends, no flag');
  }
  // Distro Packager at a grow site keeps rule 3 (a check to that site's deleaf job), and at 25th St rule 4 (nothing)
  for (const site of ['Slane', 'Imperial']) eq(kindTo(LK('Distro Packager', PL(site, site === 'Slane' ? 'named' : 'near'))), ['check', JT['Deleaf/Harvest - ' + site]], '3 at ' + site);
  eq(kindTo(LK('Distro Packager', PL('Filifera', 'named'))), [null, null], '4');
  // any other job there: the tag only (9); a shift that cannot change now (8) or still running; jobs not loaded
  for (const t of ['Cultivator', 'Driver', 'Packaging Lead', '']) eq([kindTo(LK(t, UPP())), LK(t, UPP()).tag], [[null, null], 'Near Union Pacific'], '9: ' + J(t));
  eq([kindTo(LK('Deleaf/Harvest', UPP(), CJOBS, { readonly: true })), LK('Deleaf/Harvest', UPP(), CJOBS, { readonly: true }).tag], [[null, null], 'Near Union Pacific'], '8');
  eq(kindTo(C.placeLook(Object.assign(PS('Deleaf/Harvest', UPP()), { out: null }), CJOBS, { date: '2026-10-06' })), [null, null], '8: still running');
  eq(kindTo(LK('Deleaf/Harvest', UPP(), null)), [null, null], "the person's jobs not loaded: nothing to suggest");
});
await acheck('rule 10 on the board (2026-11-03): the Job vs place flag, "Move to Distro Packager" sends the Job pick\'s own change with the reason "Clocked in at Union Pacific", and Move all clear ones leaves it out', async () => {
  const me = { email: 'boss@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N, who: me, open: true };
  const raw = edRow([PS('Deleaf/Harvest', UPP())]);
  const looks = C.placeLooks(raw, raw, [], CJOBS, ctx);
  eq(looks.map(x => [kindTo(x.look), C.placeMovable(x), C.placeInMoveAll(x)]), [[['check', 'c-pack'], true, false]]);
  const f = C.placeFlag(looks, C.TZ, false);
  eq([f, C.flagLabel(f)], [{ code: 'job_place', sev: 'warn', msg: 'On Deleaf/Harvest but clocked in at Union Pacific, a packing site, so likely Distro Packager' }, 'Job vs place']);
  eq('Move to ' + C.jobLabel(looks[0].look.to.title), 'Move to Distro Packager', 'the button (moveLabel)');
  // the button sends the editor's own job change: the times and breaks as Gusto has them, only the job moves
  const mv = C.placeMoveOp(raw, raw, [], me, ctx, 's1', looks[0].look.to);
  eq([mv.op.type, mv.op.action, mv.op.after.job, mv.op.after.in, mv.op.after.out, mv.op.after.breaks.length, mv.op.expect], ['submit', 'update', { id: 'c-pack', title: 'Distro Packager' }, ED_S1.in, ED_S1.out, 2, []]);
  ok(!C.reasonProblem(looks[0].look.reason), 'the reason passes the server\'s check');
  const sub = C.submitEdit([], raw, { shift_id: 's1', action: 'update', after: mv.op.after, note: looks[0].look.reason, expect: mv.op.expect }, { email: me.email, now: NOW_N, id: 'up1', jobs: CJOBS });
  ok(sub.ok, sub.error);
  eq([sub.edit.note, C.describeEdit(sub.edit, C.TZ)], ['Clocked in at Union Pacific', ['Job Deleaf/Harvest → Distro Packager']]);
  eq(C.placeFlag(C.placeLooks(raw, OV(raw, [sub.edit]), [sub.edit], CJOBS, ctx), C.TZ, true), null, 'moved: Distro Packager there fits, the flag is gone');
  // Move all clear ones: the plain shift at Slane goes, the one at Union Pacific stays for its button
  const day = (n, title, place) => edRow([PS(title, place)], { id: 'filifera:u' + n + ':2026-10-06', employee_uuid: 'u' + n, employee_name: 'Test Crew ' + n });
  const rows = [day(1, 'Deleaf/Harvest', PL('Slane', 'named')), day(2, 'Deleaf/Harvest', UPP()), day(3, 'Deleaf/Harvest - Slane', UPP()), day(4, 'Distro Packager', UPP()),
    day(5, 'Distro Packager', PL('Filifera', 'named', 'in', 'Union Pacific'))];   // 5: packing at both ends (review 2026-11-03)
  const S = { rows: new Map(rows.map(r => [r.id, r])) }, idx = new Map(rows.map(r => [r.id, C.placeLooks(r, r, [], CJOBS, ctx)]));
  eq(rows.map(r => C.placeFlag(idx.get(r.id), C.TZ, false) ? 'Job vs place' : null), ['Job vs place', 'Job vs place', 'Job vs place', null, null], 'the flags');
  const sent = [], toasts = [];
  const P = placeRunPage({ S, idx, me, sent, toasts, rows: () => rows });
  P.placeAllOpen();
  eq(P.PM.items.map(it => [it.k, it.to, it.reason]), [[rows[0].id, 'c-sla', 'Clocked in at Slane']], 'Move all lists only the clear one');
  await P.placeAllRun();
  eq(sent, [{ day: rows[0].id, from: 'c-plain', to: 'c-sla', note: 'Clocked in at Slane' }]);
  // its own button sends it, and Move all asked to take it is refused
  sent.length = 0;
  eq((await P.placeMove(rows[1].id, 's1', 'c-pack')).error || 'sent', 'sent');
  eq((await P.placeMove(rows[2].id, 's1', 'c-pack', { all: true, from: 'c-sla', reason: 'Clocked in at Union Pacific' })).error, 'This shift changed since the list was made. Check it again.');
  eq((await P.placeMove(rows[3].id, 's1', 'c-pack')).error, 'This shift no longer needs that move. Check it again.', 'Distro Packager there: nothing to move');
  eq(sent, [{ day: rows[1].id, from: 'c-plain', to: 'c-pack', note: 'Clocked in at Union Pacific' }]);
});
check('demo: a made-up deleaf crew with places on its last two weeks, covering every rule (clear by clock-in and by clock-out, check, needs a job, a job that starts later, two sites, elsewhere, no place, a driving job, packing at 25th St, a shift still running)', () => {
  const crew = demo.people.filter(p => p.company === 'filifera' && p.jobs.some(j => j.title === 'Deleaf/Harvest' || j.title.startsWith('Deleaf/Harvest - ')));
  eq(crew.map(p => p.department), ['Deleaf', 'Deleaf', 'Deleaf', 'Deleaf'], 'four made-up crew people');
  const pOf = r => demo.people.find(p => p.company === r.company && p.employee_uuid === r.employee_uuid);
  const kinds = new Map(), tags = new Set();
  let moveAll = 0, running = 0;
  for (const r of demo.rows) for (const s of r.shifts) {
    if (!('place' in s)) continue;
    ok(crew.includes(pOf(r)), r.id + ': a place only on the crew\'s shifts');
    eq(C.shiftPlace(s.place), s.place, 'shaped as the sync writes it: ' + J(s.place));
    ok(C.PLACE_ALL_SITES.includes(s.place.site) || s.place.site === null, 'one of the sites (the four deleaf sites and, since 2026-11-03, the packing site)');
    ok(r.work_date >= C.addDays(demo.todays.CA, -13), 'the last two weeks only');
  }
  for (const r0 of demo.rows.filter(r => crew.includes(pOf(r)))) {
    const r = C.normRow(r0), tz = C.rowTz(r);
    const looks = C.placeLooks(r, C.overlayDay(r, demo.edits.filter(e => e.day_id === r.id), { today: demo.todays.CA }), demo.edits.filter(e => e.day_id === r.id), C.personJobs(pOf(r)),
      { today: demo.todays.CA, now: NOW, who: demo.me, open: C.canEditForRun(r.work_date, tz, NOW) });
    for (const x of looks) {
      const k = (x.look.kind || 'tag') + (x.look.kind === 'needsJob' && x.look.starts ? ':starts' : '') + (x.look.at === 'out' && x.look.kind ? ':out' : '');
      kinds.set(k, (kinds.get(k) || 0) + 1); tags.add(x.look.tag);
      if (C.placeInMoveAll(x)) moveAll++;
      if (!x.shift.out) running++;
      if (x.look.kind === null && x.shift.job && x.shift.job.title === 'Driver') kinds.set('driver', 1);
      if (x.look.kind === null && x.shift.out && x.shift.job && x.shift.job.title === 'Distro Packager' && x.look.site === 'Filifera') kinds.set('pack25', 1);
    }
  }
  for (const k of ['clear', 'clear:out', 'check', 'needsJob', 'needsJob:starts', 'changed', 'tag', 'driver', 'pack25']) ok(kinds.has(k), 'the demo shows ' + k + ': ' + J([...kinds]));
  for (const t of ['At Slane', 'Near Imperial', 'At Filifera', 'Near Olympic', 'Clocked out at Slane', 'Clocked in elsewhere', '', 'Near Imperial, out at Olympic']) ok(tags.has(t), 'tag ' + J(t) + ': ' + J([...tags]));
  ok(moveAll >= 3, 'Move all clear ones has some: ' + moveAll);
  ok(running >= 1, 'a crew shift still running (Thursday 11:30 AM): ' + running);
  // any weekday it is opened, the board flags some of the crew's days
  for (let i = 0; i < 7; i++) {
    const d = D.build(Date.parse(NOW) + i * 86400000), nowI = Date.parse(NOW) + i * 86400000;
    const n = d.rows.filter(r => r.shifts.some(s => s.place)).filter(r0 => {
      const r = C.normRow(r0), p = d.people.find(x => x.employee_uuid === r.employee_uuid);
      return C.placeFlag(C.placeLooks(r, r, [], C.personJobs(p), { today: d.todays.CA, now: nowI, who: d.me, open: C.canEditForRun(r.work_date, C.rowTz(r), nowI) }), C.TZ, false);
    }).length;
    ok(n >= 6, d.today + ': ' + n + ' flagged crew days');
  }
});
check('demo (2026-11-03): the made-up crew has shifts at Union Pacific, the packing site: a deleaf job there (a check to Distro Packager, by its clock-in and by its clock-out), packing there (the tag only), and in there, out at a grow (changed sites)', () => {
  const pOf = r => demo.people.find(p => p.company === r.company && p.employee_uuid === r.employee_uuid);
  const seen = [];
  for (const r0 of demo.rows) {
    if (!r0.shifts.some(s => s.place && (s.place.site === 'Union Pacific' || s.place.other === 'Union Pacific'))) continue;
    const r = C.normRow(r0), p = pOf(r);
    eq(p.department, 'Deleaf', r.id + ': on the made-up crew');
    const looks = C.placeLooks(r, r, [], C.personJobs(p), { today: demo.todays.CA, now: NOW, who: demo.me, open: true });
    for (const x of looks) seen.push([x.shift.job.title, x.look.tag, x.look.kind, x.look.to && x.look.to.title, C.placeInMoveAll(x)]);
  }
  const has = (title, tag, kind, to) => seen.some(x => x[0] === title && x[1] === tag && x[2] === kind && x[3] === to);
  ok(has('Deleaf/Harvest', 'Near Union Pacific', 'check', 'Distro Packager'), 'a deleaf job there, by its clock-in: ' + J(seen));
  ok(has('Deleaf/Harvest - Imperial', 'Clocked out at Union Pacific', 'check', 'Distro Packager'), 'by its clock-out: ' + J(seen));
  ok(has('Distro Packager', 'Near Union Pacific', null, null), 'packing there: the tag only: ' + J(seen));
  ok(has('Deleaf/Harvest', 'Near Union Pacific, out at Olympic', 'changed', null), 'in there, out at a grow: ' + J(seen));
  ok(seen.every(x => !x[4]), 'none of them in Move all');
  ok(!/'Union Pacific'/.test(block('ts-demo')), 'the demo names the site through C.PLACE_PACK_SITES (the no-names check)');
});
// its twins (TS_GUSTO_SYNC_DIR's, else ~/gusto-sync's): the places file names the page's four deleaf sites (and, since
// 2026-11-03, a packing site only under "packing") and its job prefix, the worker's places-core.mjs reads it with the page's
// sites, and the timesheet sync's shiftPlace turns every side-file read into a place the page reads unchanged, by the agreed
// rule (C3). A sync from before the packing site (no "packing", no Union Pacific) still passes: the page reads its places the
// same way. Ids and coordinates in the places file are never printed.
{
  const named = !!process.env.TS_GUSTO_SYNC_DIR, dir = process.env.TS_GUSTO_SYNC_DIR || path.join(os.homedir(), 'gusto-sync'), where = dir.replace(os.homedir(), '~');
  let placesFile = null;   // job-places.json as read by the first check (null: none, or it did not parse)
  check('the places file (' + where + '/job-places.json) names the page\'s four deleaf sites, a packing site only as packing, and its job prefix', () => {
    const f = path.join(dir, 'job-places.json');
    if (!fs.existsSync(f)) { if (named && fs.existsSync(path.join(dir, 'ca-ts-core.mjs')) && /shiftPlace/.test(fs.readFileSync(path.join(dir, 'ca-ts-core.mjs'), 'utf8'))) throw new Error('TS_GUSTO_SYNC_DIR has places in its sync but no job-places.json'); console.log('          (skipped: no job-places.json in ' + where + ')'); return true; }
    let cfg; try { cfg = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw new Error('job-places.json does not parse'); }
    placesFile = cfg;
    const fi = cfg && cfg.filifera;
    ok(fi && typeof fi.named === 'object' && Array.isArray(fi.circles), 'filifera.named and filifera.circles');
    eq(fi.jobPrefix, C.PLACE_JOB_PREFIX, 'jobPrefix');
    // every deleaf site, and any other site only a packing site the file lists under "packing" (2026-11-03)
    const sites = [...new Set(Object.values(fi.named).concat(fi.circles.map(c => c.site)))].sort();
    const packing = fi.packing === undefined ? [] : fi.packing;
    ok(Array.isArray(packing) && packing.every(x => C.PLACE_PACK_SITES.includes(x)) && new Set(packing).size === packing.length, '"packing" lists packing sites only, each once: ' + J(packing));
    eq(sites.filter(x => C.PLACE_SITES.includes(x)), [...C.PLACE_SITES].sort(), 'its deleaf sites');
    eq(sites.filter(x => !C.PLACE_SITES.includes(x)), sites.filter(x => packing.includes(x)), 'its other sites, each a packing site it lists: ' + J(sites));
    // 150 m today; the worker takes up to 300 m (places-core.mjs PLACE_RADIUS_MAX_M, its README says to widen a circle there),
    // so a wider circle must not fail this page's check (final cross-check 2026-10-30). The page never reads the radius.
    ok(fi.circles.every(c => typeof c.radiusM === 'number' && c.radiusM > 0 && c.radiusM <= 300 && Number.isFinite(c.lat) && Number.isFinite(c.lng)), 'each circle above 0 and at most 300 m, with a centre');
  });
  // the worker's reading of the file (places-core.mjs placesConfig, 2026-11-03): the page's site lists, the file taken whole
  // (a places-core.mjs from before the packing site drops Filifera's whole section over a Union Pacific circle: install them
  // together), and a packing site's deleaf job puts no one on the crew
  let pcore = null;
  try { const f = path.join(dir, 'places-core.mjs'); pcore = fs.existsSync(f) ? await import(pathToFileURL(f).href) : null; } catch (e) { console.log('          (places-core.mjs did not load: ' + String((e && e.message) || e).split('\n')[0] + ')'); }
  check('the edit worker reads the places file with the page\'s sites (' + where + '/places-core.mjs placesConfig)', () => {
    if (!pcore || typeof pcore.placesConfig !== 'function' || !placesFile) { if (named && placesFile) throw new Error('TS_GUSTO_SYNC_DIR has job-places.json but no places-core.mjs placesConfig'); console.log('          (skipped: no places in ' + where + ' yet)'); return true; }
    eq([...pcore.PLACE_SITES], C.PLACE_SITES, 'PLACE_SITES, the deleaf sites');
    const fi = placesFile.filifera, packs = (fi && fi.packing) || [];
    if (!pcore.PLACE_PACK_SITES) { if (packs.length) throw new Error('job-places.json lists a packing site, but its places-core.mjs has no PLACE_PACK_SITES (install them together)'); console.log('          (no packing site in ' + where + ' yet)'); }
    else { eq([...pcore.PLACE_PACK_SITES], C.PLACE_PACK_SITES, 'PLACE_PACK_SITES'); eq([...pcore.PLACE_ALL_SITES], C.PLACE_ALL_SITES, 'PLACE_ALL_SITES'); }
    const read = pcore.placesConfig(placesFile);
    eq(read.problems, [], 'the worker takes the file');
    const cfg = read.companies.filifera;
    ok(cfg && cfg.jobPrefix === C.PLACE_JOB_PREFIX && cfg.plainJob === C.PLACE_PLAIN_JOB, 'its jobs');
    for (const x of C.PLACE_SITES) ok(pcore.isCrewTitle(C.PLACE_JOB_PREFIX + x, cfg), x + "'s deleaf job is a crew job");
    if (pcore.PLACE_PACK_SITES) for (const x of C.PLACE_PACK_SITES) ok(!pcore.isCrewTitle(C.PLACE_JOB_PREFIX + x, cfg), x + "'s deleaf job is no crew job");
  });
  let core = null;
  try { const f = path.join(dir, 'ca-ts-core.mjs'); core = fs.existsSync(f) ? await import(pathToFileURL(f).href) : null; } catch (e) { console.log('          (ca-ts-core.mjs did not load: ' + String((e && e.message) || e).split('\n')[0] + ')'); }
  check('the timesheet sync makes the places the page reads (' + where + '/ca-ts-core.mjs shiftPlace, the agreed rule)', () => {
    if (!core || typeof core.shiftPlace !== 'function') { if (named && fs.existsSync(path.join(dir, 'job-places.json'))) throw new Error('TS_GUSTO_SYNC_DIR has job-places.json but its ca-ts-core.mjs has no shiftPlace'); console.log('          (skipped: no places in ' + where + ' yet)'); return true; }
    if (core.PLACE_SITES) eq([...core.PLACE_SITES], C.PLACE_SITES, 'PLACE_SITES');
    if (core.CREW_JOB_PREFIX != null) eq([core.CREW_JOB, core.CREW_JOB_PREFIX], [C.PLACE_PLAIN_JOB, C.PLACE_JOB_PREFIX], 'the crew jobs');
    // the packing site (2026-11-03): the same lists, and the crew still by the deleaf sites' jobs only
    if (core.PLACE_PACK_SITES) {
      eq([[...core.PLACE_PACK_SITES], [...core.PLACE_ALL_SITES]], [C.PLACE_PACK_SITES, C.PLACE_ALL_SITES], 'PLACE_PACK_SITES and PLACE_ALL_SITES');
      if (typeof core.isPlaceCrew === 'function') for (const x of C.PLACE_PACK_SITES) eq(core.isPlaceCrew([{ id: 'j', title: C.PLACE_JOB_PREFIX + x, primary: true, start: null }]), false, x + "'s deleaf job is no crew job");
    } else if (placesFile && ((placesFile.filifera || {}).packing || []).length) throw new Error('job-places.json lists a packing site, but its ca-ts-core.mjs has no PLACE_PACK_SITES (its reads there would be dropped)');   // a half install: in the plain run too (review 2026-11-03)
    const packs = core.PLACE_PACK_SITES ? C.PLACE_PACK_SITES.filter(x => core.PLACE_PACK_SITES.includes(x)) : [];
    // the agreed rule (C3), written out: the clock-in's site, else the clock-out's, else elsewhere, else none
    const want = (i, o) => i && i.site ? Object.assign({ site: i.site, how: i.how, at: 'in' }, o && o.site && o.site !== i.site ? { other: o.site } : {})
      : o && o.site ? { site: o.site, how: o.how, at: 'out' }
      : (i && i.how === 'elsewhere') || (o && o.how === 'elsewhere') ? { site: null, how: 'elsewhere' } : { site: null, how: 'none' };
    const ends = [null, { site: 'Filifera', how: 'named' }, { site: 'Slane', how: 'named' }, { site: 'Imperial', how: 'near' }, { site: 'Olympic', how: 'near' }, { site: null, how: 'elsewhere' },
      { site: null, how: 'none', why: 'edited' }, { site: null, how: 'none', why: 'no-device' }, { site: null, how: 'none', why: 'web' }, { site: null, how: 'none' }]
      .concat(packs.map(x => ({ site: x, how: 'near' })));
    let n = 0;
    for (const i of ends) for (const o of ends) {
      const got = core.shiftPlace({ at: '2026-10-30T23:00:00Z', in: i, out: o });
      // a read with no clock-out was taken while the shift ran: a shift since ended may leave it out until a newer read
      if (got === null && o === null) { n++; continue; }
      ok(got && !('why' in got), 'a place, never its why: ' + J([i, o, got]));
      const sk = x => x && Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]]));
      eq(sk(C.shiftPlace(got)), sk(Object.assign({ at: 'in' }, got)), 'the page reads it as written: ' + J([i, o]));
      const w = want(i, o), g = Object.assign({}, got);
      if (!w.site) delete g.at;   // elsewhere and none: the end it was is the sync's to say
      eq(sk(g), sk(w), J([i, o])); n++;
    }
    // a shift still running: only its clock-in
    if (core.shiftPlace.length >= 1) eq(core.shiftPlace({ in: { site: 'Slane', how: 'named' }, out: { site: 'Imperial', how: 'near' } }, { open: true }), { site: 'Slane', how: 'named', at: 'in' }, 'still running');
    console.log('          (' + n + ' in/out reads compared)');
  });
}

// ---------------------------------------------------------------------------------------------
// 20b. a Job vs place warning marked as checked (Gianni 2026-11-20: "we should probably have an option to officially dismiss
//      a job vs place warning in case it was actually correct"): ts_flag_dismissals, C.placeDismissed, the flag, the Move
//      button and Move all leaving a checked shift, Job is right and its Undo, the page before the SQL is applied, the demo
//      twin. Made-up people, jobs, sites and days only.
// ---------------------------------------------------------------------------------------------
// a check as the server stores it: the shift's job title and its place as Postgres writes the jsonb (C.placeText)
const DZ = (o, place) => Object.assign({ id: 'd1', day_id: 'filifera:e1:2026-10-06', company: 'filifera', employee_uuid: 'e1', work_date: '2026-10-06', shift_id: 's1',
  code: 'job_place', job: 'Distro Packager', place: C.placeText(place || PL('Slane', 'named')), reason: null, dismissed_by: 'lead@wizardtrees.com',
  dismissed_at: '2026-10-07T17:15:00Z', undone_by: null, undone_at: null }, o || {});
check('C.placeDismissed: a check holds only on its day, shift and code, while the job and place Gusto has (the ts_days row) are the ones it was made on, and not undone', () => {
  const raw = edRow([PS('Distro Packager', PL('Slane', 'named'))]);
  eq(C.placeText(PL('Slane', 'named')), '{"at": "in", "how": "named", "site": "Slane"}', 'the place as Postgres writes the jsonb');
  eq(C.placeText(PL('Imperial', 'near', 'in', 'Olympic')), '{"at": "in", "how": "near", "site": "Imperial", "other": "Olympic"}', 'keys shortest first');
  eq(C.placeText(PL(null, 'elsewhere')), '{"at": "in", "how": "elsewhere", "site": null}');
  const d = DZ();
  eq(C.placeDismissed(raw, raw.shifts[0], [d]), d, 'it holds');
  eq(C.placeDismissed(raw, 's1', [d]), d, 'by the shift id too');
  eq(C.placeDismissed(raw, raw.shifts[0], [DZ({ place: { site: 'Slane', how: 'named', at: 'in' } })]).id, 'd1', 'a place stored as an object reads the same');
  eq(C.placeDismissed(raw, raw.shifts[0], [DZ({ place: '{"site":"Slane","at":"in","how":"named"}' })]).id, 'd1', 'and as JSON in another order');
  eq(C.placeDismissed(raw, raw.shifts[0], [DZ({ job: ' Distro Packager ' })]).id, 'd1', 'spaces around the title read the same');
  // the job Gusto has changed since (the board's flag comes back if the new job still does not fit)
  eq(C.placeDismissed(edRow([PS('Deleaf/Harvest', PL('Slane', 'named'))]), 's1', [d]), null, 'job changed');
  eq(C.placeDismissed(edRow([PS('Distro Packager', PL('Imperial', 'near'))]), 's1', [d]), null, 'place changed (site)');
  eq(C.placeDismissed(edRow([PS('Distro Packager', PL('Slane', 'named', 'out'))]), 's1', [d]), null, 'place changed (clocked out there only)');
  eq(C.placeDismissed(edRow([PS('Distro Packager', PL('Slane', 'named', 'in', 'Imperial'))]), 's1', [d]), null, 'place changed (out at another site)');
  eq(C.placeDismissed(edRow([PS('Distro Packager', null)]), 's1', [d]), null, 'no place any more');
  eq(C.placeDismissed(raw, 's1', [DZ({ undone_at: '2026-10-07T18:00:00Z', undone_by: 'lead@wizardtrees.com' })]), null, 'undone');
  eq(C.placeDismissed(raw, 's1', [DZ({ shift_id: 's2' })]), null, 'another shift');
  eq(C.placeDismissed(raw, 's1', [DZ({ day_id: 'filifera:e1:2026-10-05' })]), null, 'another day');
  eq(C.placeDismissed(raw, 's1', [DZ({ code: 'midnight_split' })]), null, 'another code');
  eq(C.placeDismissed(raw, 'nope', [d]), null, 'a shift not on the day');
  eq(C.placeDismissed(raw, { id: null }, [d]), null, 'a shift added here (no Gusto id)');
  eq([C.placeDismissed(raw, 's1', []), C.placeDismissed(raw, 's1', null), C.placeDismissed(null, 's1', [d])], [null, null, null]);
  eq(C.placeDismissed(raw, 's1', [d, DZ({ id: 'd2', dismissed_at: '2026-10-07T19:00:00Z' })]).id, 'd2', 'the newest that holds');
  // Gusto's job, not a waiting change: a check holds on the ts_days row whatever waits here
  eq(C.checkedText(d, C.TZ), 'Checked: job is right · lead@wizardtrees.com · Oct 7', 'who and the day, on the row clock');
  eq(C.checkedText(DZ({ dismissed_at: '2026-10-08T05:30:00Z' }), C.TZ), 'Checked: job is right · lead@wizardtrees.com · Oct 7', 'late evening Pacific is still that day');
  eq(C.checkedText(d, C.TZ, '7:03 AM'), '7:03 AM shift checked: job is right · lead@wizardtrees.com · Oct 7', 'a day with more than one shift: one colon, by its start');
});
check('a checked shift gives no Job vs place flag, no Move button and is never in Move all; its tag stays; a day with two flagged shifts, one checked, keeps the other\'s flag', () => {
  const me = { email: 'boss@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N, who: me, open: true };
  const raw = edRow([PS('Deleaf/Harvest', PL('Slane', 'named')), Object.assign(onJob(ES('s2', '16:00', '18:00'), SJ('c-pack', 'Distro Packager')), { place: PL('Imperial', 'near') })]);
  const before = C.placeLooks(raw, raw, [], CJOBS, ctx);
  eq(before.map(x => [x.shift.id, x.look.kind, x.dismissed]), [['s1', 'clear', null], ['s2', 'check', null]], 'both flagged, none checked');
  const f0 = C.placeFlag(before, C.TZ, true);
  ok(/^7:00 AM shift: .*\. 4:00 PM shift: /.test(f0.msg), 'one flag naming both: ' + f0.msg);
  eq(C.placeLooks(raw, raw, [], CJOBS, Object.assign({ dismissals: [] }, ctx)).map(x => x.dismissed), [null, null], 'no checks read: as before');
  // the 7:00 AM one checked: the day keeps the 4:00 PM one's flag
  const d1 = DZ({ id: 'k1', job: 'Deleaf/Harvest' });
  const one = C.placeLooks(raw, raw, [], CJOBS, Object.assign({ dismissals: [d1] }, ctx));
  eq(one.map(x => [x.shift.id, x.look.kind, x.look.tag, x.dismissed && x.dismissed.id]), [['s1', 'clear', 'At Slane', 'k1'], ['s2', 'check', 'Near Imperial', null]], 'the look and tag stay');
  eq(C.placeFlag(one, C.TZ, true), { code: 'job_place', sev: 'warn', msg: '4:00 PM shift: On Distro Packager but clocked in at Imperial, so maybe Deleaf/Harvest - Imperial (packing there can be real)' }, 'only the other one');
  eq(one.map(x => [C.placeMovable(x), C.placeInMoveAll(x)]), [[false, false], [true, false]], 'no button, never in Move all');
  // both checked: no flag at all
  const d2 = DZ({ id: 'k2', shift_id: 's2', job: 'Distro Packager', place: C.placeText(PL('Imperial', 'near')) });
  const both = C.placeLooks(raw, raw, [], CJOBS, Object.assign({ dismissals: [d1, d2] }, ctx));
  eq([C.placeFlag(both, C.TZ, true), both.map(x => x.look.tag)], [null, ['At Slane', 'Near Imperial']], 'no flag, the tags stay');
  // the job changed in Gusto since: the check no longer counts and the flag comes back (the new job still does not fit)
  const moved = edRow([PS('Distro Packager', PL('Slane', 'named')), raw.shifts[1]]);
  const back = C.placeLooks(moved, moved, [], CJOBS, Object.assign({ dismissals: [d1, d2] }, ctx));
  eq([back.map(x => !!x.dismissed), C.placeFlag(back, C.TZ, true).msg], [[false, true], '7:00 AM shift: On Distro Packager but clocked in at Slane, so maybe Deleaf/Harvest - Slane (packing there can be real)'], 'the flag is back for the changed one');
  // a job change waiting here is not Gusto's, and the check was made on Gusto's job: while the board shows another job the
  // check does not count (that job's own flag shows) and no check may be made (asGusto false: Job is right would store
  // Gusto's job, not the one shown). A change of the times only keeps the check.
  const wait = ED({ id: 'w1', shift_id: 's2', after: Object.assign(AFTER('16:00', '18:00'), { job: { id: 'c-cult', title: 'Cultivator' } }), times_status: 'pending' });
  const wl = C.placeLooks(raw, OV(raw, [wait]), [wait], CJOBS, Object.assign({ dismissals: [d2] }, ctx));
  eq(wl.map(x => [x.shift.id, x.asGusto, !!x.dismissed]), [['s1', true, false], ['s2', false, false]], 'a waiting job change: the check does not count');
  const times = ED({ id: 'w3', shift_id: 's2', after: AFTER('16:00', '18:30'), times_status: 'pending' });
  eq(C.placeLooks(raw, OV(raw, [times]), [times], CJOBS, Object.assign({ dismissals: [d2] }, ctx)).map(x => [x.asGusto, !!x.dismissed]), [[true, false], [true, true]], 'a waiting change of the times keeps it');
  // the review's case: Gusto has Distro Packager at Slane, checked; plain Deleaf/Harvest waits here (clear): its flag shows
  const gp = edRow([PS('Distro Packager', PL('Slane', 'named'))]);
  const toPlain = ED({ id: 'w2', before: C.shiftSnap(gp.shifts[0]), after: Object.assign(AFTER('07:00', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]), { job: { id: 'c-plain', title: 'Deleaf/Harvest' } }), times_status: 'pending' });
  const gl = C.placeLooks(gp, OV(gp, [toPlain]), [toPlain], CJOBS, Object.assign({ dismissals: [DZ({ id: 'kp' })] }, ctx));
  eq([gl[0].shift.job.title, gl[0].look.kind, gl[0].asGusto, gl[0].dismissed], ['Deleaf/Harvest', 'clear', false, null], 'the waiting job is not hidden by the check on Gusto\'s');
  eq(C.placeFlag(gl, C.TZ, false).msg, 'On Deleaf/Harvest but clocked in at Slane, so likely Deleaf/Harvest - Slane', 'its flag shows');
  eq(C.placeLooks(gp, gp, [], CJOBS, Object.assign({ dismissals: [DZ({ id: 'kp' })] }, ctx)).map(x => [x.asGusto, x.dismissed && x.dismissed.id]), [[true, 'kp']], 'with nothing waiting it holds');
  // the totals, the stripe and Flagged only follow the flag (withPlaces adds it only when placeFlag gives one)
  ok(/const f = C\.placeFlag\(looks, C\.rowTz\(r\), r\.shifts\.filter\(s => !s\.hours_only\)\.length > 1\);\s*return f \? Object\.assign\(\{\}, r, \{ flags: \(r\.flags \|\| \[\]\)\.concat\(\[f\]\) \}\) : r;/.test(appFn('withPlaces')), 'withPlaces: the flag only when placeFlag gives one');
  ok(/dismissals: dismissalsFor\(raw\.id\)/.test(appFn('placeLooksFor')), 'the board passes the day\'s checks');
  // CSV: a checked flag is not in the Flags column (buildCsv reads the board's flags)
  const csv = C.buildCsv([Object.assign({}, raw, { flags: [C.placeFlag(one, C.TZ, true)] })], {});
  ok(/4:00 PM shift: On Distro Packager/.test(csv) && !/7:00 AM shift/.test(csv), 'CSV: only the flag still standing');
});
await acheck('Move all skips a checked shift, and the button refuses one checked since its list was made', async () => {
  const me = { email: 'boss@wizardtrees.com', is_admin: true }, ctx = { today: '2026-10-07', now: NOW_N, who: me, open: true };
  const day = (n, title, place) => edRow([PS(title, place)], { id: 'filifera:k' + n + ':2026-10-06', employee_uuid: 'k' + n, employee_name: 'Test Crew ' + n });
  const rows = [1, 2, 3].map(n => day(n, 'Deleaf/Harvest', PL('Slane', 'named')));
  const checks = [DZ({ id: 'c2', day_id: rows[1].id, employee_uuid: 'k2', job: 'Deleaf/Harvest' })];
  const S = { rows: new Map(rows.map(r => [r.id, r])) }, idx = new Map(rows.map(r => [r.id, C.placeLooks(r, r, [], CJOBS, Object.assign({ dismissals: checks }, ctx))]));
  const sent = [], toasts = [];
  const P = placeRunPage({ S, idx, me, sent, toasts, rows: () => rows, dismissals: checks });
  P.placeAllOpen();
  eq(P.PM.items.map(it => it.k), [rows[0].id, rows[2].id], 'the checked one is not listed');
  await P.placeAllRun();
  eq(sent.map(x => x.day), [rows[0].id, rows[2].id], 'and not moved');
  sent.length = 0;
  eq((await P.placeMove(rows[1].id, 's1', 'c-sla')).error, 'This shift no longer needs that move. Check it again.', 'its button (from a board drawn before the check) is refused');
  eq(sent, [], 'nothing went');
});
// The page's Job is right pieces, run as written with stand-ins: o.me (S.me), o.state (S.dismissState), o.demo, o.idx (the
// board's looks), o.busy (PD.busy)
function okPage(o) {
  const app = block('ts-app'), line = re => { const m = app.match(re); if (!m) throw new Error('not in the page: ' + re); return m[0]; };
  const code = [line(/\n  const PD = \{[^\n]*\n/), line(/\n  const OK_TIP = [^\n]*\n/), line(/\n  const plTip = [^\n]*\n/),
    line(/\n  const whoWords = [^\n]*\n/), ...['dismissOn', 'placeLooksOf', 'placeOks', 'placeChecks', 'shiftAt', 'okBtns', 'checkLines'].map(appFn),
    'for (const k of BUSY) PD.busy.add(k);', 'return { okBtns, checkLines, placeOks, placeChecks, dismissOn, plTip, OK_TIP };'].join('\n');
  return new Function('C', 'h', 'S', 'DEMO', 'placeIdx', 'BUSY', code)(C, C.h, { me: o.me === undefined ? { email: 'boss@wizardtrees.com' } : o.me, dismissState: o.state || 'ok' }, !!o.demo, o.idx, o.busy || []);
}
check('Job is right: under a flagged shift for any signed-in sign-in once the server has the table (or the demo), whoever may change the day; never on a checked or unflagged shift; Saving... while it goes; the Checked line with Undo', () => {
  const ctx = { today: '2026-10-07', now: NOW_N, who: { email: 'boss@wizardtrees.com', is_admin: true }, open: true };
  const raw = edRow([PS('Deleaf/Harvest', PL('Slane', 'named'))]);
  const lk = ds => new Map([[raw.id, C.placeLooks(raw, raw, [], CJOBS, Object.assign({ dismissals: ds || [] }, ctx))]]);
  const P = okPage({ idx: lk() });
  const html = String(P.okBtns(raw, 'xs'));
  ok(new RegExp('^<button type="button" class="btn xs pok" data-act="place-ok" data-k="' + raw.id + '" data-s="s1" title="Mark this Job vs place warning as checked, for everyone\\. Nothing changes in Gusto\\.">Job is right</button>$').test(html), 'the button: ' + html);
  eq(P.OK_TIP, 'Mark this Job vs place warning as checked, for everyone. Nothing changes in Gusto.');
  eq(String(P.checkLines(raw)), '', 'nothing checked yet');
  // the same for a manager who cannot pick jobs or change the day: the server decides who may (placeOks asks neither)
  ok(!/canEditRow|jobPick|mayJob|mayEdit/.test(appFn('placeOks') + appFn('okBtns')), 'not tied to the editor\'s rules');
  // before the SQL is applied (missing), a failed first read (error), not signed in: nothing new; the demo always has it
  for (const state of ['missing', 'error', 'off']) eq(String(okPage({ idx: lk(), state }).okBtns(raw, 'xs')), '', state + ': no button');
  eq(String(okPage({ idx: lk(), me: null }).okBtns(raw, 'xs')), '', 'signed out: no button');
  ok(/>Job is right</.test(String(okPage({ idx: lk(), state: 'off', demo: true }).okBtns(raw, 'xs'))), 'demo: the button');
  // busy
  ok(/ disabled>Saving\.\.\.<\/button>$/.test(String(okPage({ idx: lk(), busy: [raw.id + '|s1'] }).okBtns(raw, ''))), 'Saving... and disabled while it goes');
  // checked: no button, the line with Undo (Undo only while the server has the table)
  const d = DZ({ id: 'q1', job: 'Deleaf/Harvest' }), Pc = okPage({ idx: lk([d]) });
  eq(String(Pc.okBtns(raw, 'xs')), '', 'checked: no button');
  const LINE = '<span>Checked: job is right</span> · <span>lead@<wbr>wizardtrees.com</span> · <span>Oct 7</span>';
  const UNDO = '<button type="button" class="linkbtn no-print" data-act="place-undo" data-id="q1" title="Show this Job vs place warning again, for everyone">Undo</button>';
  eq(String(Pc.checkLines(raw)), '<div class="pck"><div class="pck-l">' + LINE + UNDO + '</div></div>', 'the phone card: the whole line');
  eq(String(Pc.checkLines(raw)).replace(/<[^>]+>/g, ''), 'Checked: job is right · lead@wizardtrees.com · Oct 7Undo', 'the words: what, who, the day');
  // the tables' narrow Flags column (review 2026-11-20: five lines tall before): the day and Undo, the whole line in its bubble
  eq(String(Pc.checkLines(raw, true)), '<div class="pck"><div class="pck-l" title="Checked: job is right · lead@wizardtrees.com · Oct 7"><span>Job checked Oct\u00a07</span>' + UNDO + '</div></div>', 'the tables: short');
  ok(!/pck-t|pck-s|pck-w/.test(src), 'no line-per-part rules left');
  ok(/\.pck\{[^}]*color:var\(--muted\)/.test(src), 'muted, not faint: 4.5:1 or better on the row');
  ok(/disabled>Undoing\.\.\.<\/button>/.test(String(okPage({ idx: lk([d]), busy: ['q1'] }).checkLines(raw))), 'Undoing... while it goes');
  eq(String(okPage({ idx: lk([d]), state: 'error' }).checkLines(raw)), '<div class="pck"><div class="pck-l">' + LINE + '</div></div>', 'a later read failed: the line, no Undo');
  // a waiting job change on the shift: no Job is right (it would store Gusto's job, not the one shown)
  const wj = ED({ id: 'w9', after: Object.assign(AFTER('07:00', '15:30', [['09:00', '09:10', 'rest'], ['11:30', '12:00', 'meal']]), { job: { id: 'c-pack', title: 'Distro Packager' } }), times_status: 'pending' });
  const wb = OV(raw, [wj]), wlk = new Map([[raw.id, C.placeLooks(raw, wb, [wj], CJOBS, ctx)]]);
  eq([wlk.get(raw.id)[0].look.kind, String(okPage({ idx: wlk }).okBtns(wb, 'xs'))], ['check', ''], 'a waiting job change: flagged, no Job is right');
  eq(Pc.plTip(lk([d]).get(raw.id)[0], raw), 'At Slane. Checked: job is right · lead@wizardtrees.com · Oct 7', 'the tag\'s bubble says it was checked');
  eq(P.plTip(lk().get(raw.id)[0], raw), 'On Deleaf/Harvest but clocked in at Slane, so likely Deleaf/Harvest - Slane', 'else what the place says');
  // a shift whose job fits: no button
  const fits = edRow([PS('Deleaf/Harvest - Slane', PL('Slane', 'named'))]);
  eq(String(okPage({ idx: new Map([[fits.id, C.placeLooks(fits, fits, [], CJOBS, ctx)]]) }).okBtns(fits, 'xs')), '', 'no flag: no button');
  // two flagged shifts: each by its start, like the Move button
  const two = edRow([PS('Deleaf/Harvest', PL('Slane', 'named')), Object.assign(onJob(ES('s2', '16:00', '18:00'), SJ('c-pack', 'Distro Packager')), { place: PL('Imperial', 'near') })]);
  const P2 = okPage({ idx: new Map([[two.id, C.placeLooks(two, two, [], CJOBS, ctx)]]) });
  eq((String(P2.okBtns(two, 'xs')).match(/>[^<]+<\/button>/g) || []), ['>7:00 AM: Job is right</button>', '>4:00 PM: Job is right</button>']);
  // and once one is checked, its line by its start, one colon (review 2026-11-20: "7:03 AM shift: Checked: job is right")
  const dt2 = DZ({ id: 'q2', shift_id: 's2', job: 'Distro Packager', place: C.placeText(PL('Imperial', 'near')) });
  const P3 = okPage({ idx: new Map([[two.id, C.placeLooks(two, two, [], CJOBS, Object.assign({ dismissals: [dt2] }, ctx))]]) });
  eq([String(P3.checkLines(two)).replace(/<[^>]+>/g, ''), String(P3.checkLines(two, true)).replace(/<[^>]+>/g, '')],
    ['4:00 PM shift checked: job is right · lead@wizardtrees.com · Oct 7Undo', '4:00 PM job checked Oct\u00a07Undo'], 'two shifts: by its start');
  // part of a day (C.workRows) offers only its own shifts
  eq((String(P2.okBtns(Object.assign({}, two, { part: true, shifts: [two.shifts[1]] }), 'xs')).match(/data-s="[^"]+"/g) || []), ['data-s="s2"'], 'a part: its own shift only');
  // where it sits: beside the move under the flags (never printed), and in a phone card beside the move, or alone for whoever
  // cannot change the day; the Checked line under the flags in both
  const fc = appFn('flagsCell'), db = appFn('detailBody');
  ok(/ok = okBtns\(r, 'xs'\)/.test(fc) && /\$\{mv \|\| ok \? h`<div class="pmv no-print">\$\{mv\}\$\{ok\}<\/div>` : ''\}\$\{checkLines\(r, true\)\}/.test(fc), 'the flags cell: ' + fc);
  // a phone card (review 2026-11-20): Move and Job is right in a group of their own, a whole line, before Edit and Add a note
  ok(/ok = okBtns\(r, ''\)/.test(db) && /\$\{mv \|\| ok \? h`<div class="pd-place">\$\{mv\}\$\{ok\}<\/div>` : ''\}<button/.test(db) && /: ok \? h`<div class="pd-act"><div class="pd-place">\$\{ok\}<\/div><\/div>` : ''/.test(db) && /\$\{checkLines\(r\)\}/.test(db), 'the phone card');
  ok(/\.pd-place\{display:flex;flex-wrap:wrap;gap:8px;flex-basis:100%\}/.test(src), 'the group takes a line of its own');
  ok(/title="\$\{plTip\(pp\[i\], r\)\}"/.test(appFn('dayRowOf')) && /title="\$\{plTip\(pp\[i\], r\)\}"/.test(appFn('empRow')), 'the tag\'s bubble in both tables');
  ok(/pl && pl\.dismissed \? h`<p class="ed-plh ok">\$\{C\.checkedText\(pl\.dismissed, tz\)\}<\/p>`/.test(appFn('entryHtml')), 'the editor says it was checked, muted');
  ok(/case 'place-ok': askPlace\('ok', d\.k, d\.s, '', el\); break;/.test(block('ts-app')) && /case 'place-undo': placeUndoOne\(d\.id\); break;/.test(block('ts-app')), 'the clicks');
  const phone = src.match(new RegExp(PHONE_CSS.replace(/[()]/g, '\\$&') + '\\{([\\s\\S]*?)\\n  \\}\\n'))[1];
  ok(/\.pd-act \.btn\.pok\{min-height:44px\}/.test(phone) && /\.btn\.pok\{white-space:normal;/.test(src) && /\.pck\{[^}]*overflow-wrap:anywhere\}/.test(src), 'tap-sized on phones, long words wrap');
  ok(!/<select/i.test(src), 'no <select>');
});
// (2026-11-28) crew lines not on Gusto: read through crew_board(), shown only in the views it names, apart from the Gusto rows
check('crew lines not on Gusto: the line as read (hours only), the board filters, totals, By Day and By Employee groupings, where a pay period stands', () => {
  const L = (o) => C.crewLine(Object.assign({ id: 'x1', work_date: '2026-11-17', first: 'Thimble', last: 'Mossbottom', team: 'Deleaf crew', site: 'Slane', category: 'harvest', clock_in: '07:05', clock_out: '15:35', break_minutes: 30, hours: 8, period: '2026-11-07', rate: 20, total: 160 }, o));
  const a = L();
  eq(a, { id: 'x1', work_date: '2026-11-17', name: 'Thimble Mossbottom', team: 'Deleaf crew', site: 'Slane', kind: 'deleaf', in: '07:05', out: '15:35', break_min: 30, people: 1, worked_min: 480, period: '2026-11-07' }, 'no pay kept even when sent');
  eq([L({ people: 6, hours: 8 }).people, L({ people: 6, hours: 8 }).worked_min, L({ people: 0 }).people, L({ people: null }).people], [6, 2880, 1, 1], 'a harvest line for a crew of 6 counts its hours six times');
  eq([L({ category: 'distro' }).kind, L({ clock_in: '7:05:00' }).in, L({ clock_out: null }).out, L({ hours: null }).worked_min, L({ break_minutes: -5 }).break_min, L({ first: '', last: '' }).name, L({ period: 'x' }).period],
    ['pack', '07:05', '', 0, 0, 'No name', null], 'the odd shapes');
  eq([C.crewLine(null), C.crewLine({ id: '', work_date: '2026-11-17' }), C.crewLine({ id: 'y', work_date: '11/17' })], [null, null, null], 'unreadable lines are dropped');
  eq([C.crewClock('07:05'), C.crewClock('12:00'), C.crewClock('00:30'), C.crewClock('15:35'), C.crewClock('')], ['7:05 AM', '12:00 PM', '12:30 AM', '3:35 PM', '']);
  const b = L({ id: 'x2', first: 'Marigold', last: 'Nettlewhim', site: 'Olympic' }), c = L({ id: 'x3', work_date: '2026-11-18', category: 'distro', site: 'Filifera', first: 'Bramble', last: 'Puddlefoot' });
  const d = L({ id: 'x4', work_date: '2026-11-18', clock_in: '06:00', clock_out: '09:00', hours: 3 });
  const all = [a, b, c, d];
  eq(C.crewFilter(all, {}).map(l => l.id), ['x3', 'x4', 'x2', 'x1'], 'newest day first, then A-Z');
  eq(C.crewFilter(all, { from: '2026-11-18', to: '2026-11-18' }).map(l => l.id), ['x3', 'x4'], 'the range');
  eq(C.crewFilter(all, { search: 'mOSS' }).map(l => l.id), ['x4', 'x1'], 'the name search');
  eq(C.crewFilter(all, { work: 'pack' }).map(l => l.id), ['x3'], 'Packaging');
  eq(C.crewFilter(all, { work: 'deleaf', site: 'Slane' }).map(l => l.id), ['x4', 'x1'], 'Deleaf/Harvest at one location');
  eq(C.crewFilter(all, { work: 'pack', site: 'Slane' }).map(l => l.id), ['x3'], 'a location only narrows Deleaf/Harvest');
  eq(C.crewFilter(all, { flaggedOnly: true }), [], 'no flags on a crew line, so none while Flagged is on');
  eq(C.crewTotals(all), { lines: 4, people: 3, days: 4, worked_min: 1620 });
  eq([...C.crewByDay(C.crewFilter(all, {})).keys()], ['2026-11-18', '2026-11-17']);
  const ps = C.crewByPerson(C.crewFilter(all, {}));
  eq(ps.map(p => [p.name, p.lines.map(l => l.id), p.totals.days]), [['Bramble Puddlefoot', ['x3'], 1], ['Marigold Nettlewhim', ['x2'], 1], ['Thimble Mossbottom', ['x1', 'x4'], 2]], 'A-Z, days oldest first');
  const days = C.crewDays([{ date: '2026-11-19', rows: [1], totals: {} }, { date: '2026-11-17', rows: [1], totals: {} }], C.crewByDay(all));
  eq(days.map(x => [x.date, x.rows.length]), [['2026-11-19', 1], ['2026-11-18', 0], ['2026-11-17', 1]], 'a crew-only day gets its own section, in date order');
  const P = (sub, today) => C.crewPeriodLine('2026-11-07', sub, today || '2026-11-28', C.TZ);
  const old = C.crewPeriodLine('2026-10-24', null, '2026-11-28', C.TZ);
  eq([old.short, old.tone, old.old, /before the Crew hours page/.test(old.text)], ['', 'open', true, true], 'a period before the Crew hours page: never "not submitted"');
  eq(C.crewPeriodLine('2026-10-24', { status: 'approved', approved_at: '2026-11-03T18:00:00Z' }, '2026-11-28', C.TZ).short, 'Approved', 'unless it has a row');
  eq([P(null).short, P(null).text, P(null, '2026-11-15').short], ['Not submitted', 'Nov 7 - Nov 20, 2026: not submitted yet'.replace('Nov 7 - Nov 20, 2026', C.fmtRange('2026-11-07', '2026-11-20')), 'Open']);
  eq([P({ status: 'submitted', submitted_at: '2026-11-21T19:00:00Z' }).short, P({ status: 'approved', approved_at: '2026-11-23T18:00:00Z' }).text],
    ['Submitted', C.fmtRange('2026-11-07', '2026-11-20') + ': approved Nov 23']);
  eq(C.crewPeriodLine(null, null, '2026-11-28', C.TZ).short, '', 'no period: nothing said');
});
check('crew lines not on Gusto on the page: read with the days (never throws), only in a view crew_board names, apart from the Gusto rows with a Not on Gusto pill; Fix only for whoever may change that period; the demo shows them in its deleaf crew view', () => {
  const app = block('ts-app');
  ok(/const cz = fetchCrewBoard\(from, to\);/.test(appFn('fetchDays')) && /await cz;/.test(appFn('fetchDays')), 'with the days');
  const f = appFn('fetchCrewBoard');
  ok(/sb\.rpc\('crew_board', \{ p_from: from, p_to: to \}\)/.test(f) && /NG\.state = isSetupError\(e\) \? 'missing'/.test(f) && /catch \(e\)/.test(f), 'the read, and a server without it shows nothing');
  ok(/NG\.views\.includes\(v\.id\)/.test(appFn('crewOn')) && /S\.region !== 'NY'/.test(appFn('crewOn')), 'only the views it names');
  ok(/C\.crewFilter\(\[\.\.\.NG\.rows\.values\(\)\], \{ from: S\.from, to: S\.to, search: S\.q, flaggedOnly: S\.flaggedOnly, work: w, site: w === 'deleaf' \? S\.site : '' \}\)/.test(appFn('crewShown')), 'the board\'s filters');
  ok(/const crew = crewShown\(\);/.test(appFn('renderContent')) && /if \(rows\.length \|\| crew\.length \|\| gm\.length\) \{/.test(appFn('renderContent')), 'a view with crew lines only still draws');
  for (const fn of ['crewDayCard', 'crewEmpHTML', 'crewCard', 'crewDayCards', 'crewPeopleCards', 'renderCrewBar']) ok(/Not on Gusto/.test(appFn(fn)), fn + ' says Not on Gusto');
  ok(/crewDayCard\(ng\.get\(d\.date\)\)/.test(appFn('flatDayView')) && /crewEmpHTML\(crew\)/.test(appFn('flatEmpView')) && /crewDayCards\(ng\.get\(d\.date\)\)/.test(appFn('phoneFlatDay')) && /crewPeopleCards\(crew\)/.test(appFn('phoneFlatEmp')), 'each view');
  ok(!/\brate\b|\btotal\b|\$\d|pay_rate|default_rate/.test(appFn('crewTr') + appFn('crewCard') + appFn('crewEmpHTML')), 'hours only, never pay');
  ok(/l\.period < C\.CREW_FIRST_PERIOD/.test(appFn('crewFix')) && /NG\.me\.can_approve \|\| \(NG\.me\.can_enter && !NG\.periods\.get\(l\.period\)\)/.test(appFn('crewFix')) && /crew-hours\.html\?period=/.test(appFn('crewFix')), 'Fix: the Crew hours page on the period, only while it can change there');
  // a range whose crew read hasn't come back or failed never says "none entered" (2026-11-28 review)
  ok(/if \(!crewCovered\(S\.from, S\.to\)\) \{/.test(appFn('renderCrewBar')) && /Couldn't read the crew hours not on Gusto for these days\./.test(appFn('renderCrewBar')) && /NG\.fetched = mergeRanges\(NG\.fetched\.concat/.test(appFn('fetchCrewBoard')), 'a range read only when crew_board answered');
  ok(/NG\.fetched = \[\];/.test(appFn('reload')) && /!crewCovered\(from, to\)\) fetchCrewBoard\(from, to\)/.test(appFn('setRange')), 'Reload and a range already loaded ask again');
  ok(/per\.has\(k\)/.test(appFn('fetchCrewBoard')), 'a line paid with a later period refreshes that period too');
  ok(/crewAll/.test(appFn('renderContent')) && /crewAll \? plural\(crewAll, 'crew line', 'crew lines'\) \+ ' not on Gusto' : ''/.test(appFn('renderContent')) && /' in this range, but none match\.'/.test(appFn('renderContent')), 'filters that hide only crew lines offer Clear filters');
  ok(/The crew lines not on Gusto aren\\'t in the file/.test(appFn('exportCsv')), 'the CSV says the crew lines are not in it');
  ok(/workSitesNow\(base\)/.test(appFn('renderControls')) && /workSitesNow\(base\)/.test(appFn('render')), "the crew lines' locations are offered");
  ok(/renderCrewBar\(\);/.test(appFn('render')) && /<div class="ngbar" id="crewBar" role="region" aria-label="Crew hours not on Gusto" hidden><\/div>/.test(markup), 'the bar above the board');
  ok(!/edit-day|place-move|place-ok|data-act/.test(appFn('crewTr') + appFn('crewCard')), 'no Edit, Move or Job is right on a crew line');
  // the demo: its deleaf crew view shows made-up crew lines; nothing else does
  ok(demo.crewBoard && demo.crewBoard.views.join() === 'deleaf-crew' && demo.crewBoard.rows.length > 10, 'demo crew lines');
  ok(demo.views.some(v => v.id === demo.crewBoard.views[0]), 'the demo has the view that shows them');
  ok(demo.crewBoard.rows.every(r => C.crewLine(r) && r.work_date < demo.today), 'all readable, none today or ahead');
  ok(/NG\.rows = new Map\(\(cb\.rows \|\| \[\]\)\.map\(C\.crewLine\)/.test(appFn('loadDemo')), 'the demo page loads them');
  const sql = fs.existsSync(new URL('../supabase/crew-hours-board.sql', import.meta.url)) ? fs.readFileSync(new URL('../supabase/crew-hours-board.sql', import.meta.url), 'utf8') : '';
  ok(sql && /security definer/.test(sql) && /grant execute on function public\.crew_board\(date, date\) to authenticated/.test(sql) && /revoke all on function public\.crew_board\(date, date\) from public, anon/.test(sql), 'crew_board: definer, signed-in only');
  ok(!/'rate'|'total'/.test(sql) && /public\.crew_row_is_crew\(s\)/.test(sql) && !/@wizardtrees\.com/.test(sql), 'no pay, the crew rule, no addresses in the file');
});
await acheck('crew corrections follow the assigned pay period without copying hours into work-date totals', async () => {
  const carry = { id: 1, first: 'Test <Alpha>', work_date: '2026-11-20', period: '2026-12-05', hours: 4.25,
    category: 'harvest', site: 'Site A', note: 'private-note', rate: 'private-rate', correction: true };
  const marked = { ...carry, id: 2, first: 'Test Beta', work_date: '2026-12-11', hours: 3 };
  const regular = { ...marked, id: 3, first: 'Test Gamma', hours: 2, correction: false };
  carry.display_name = 'Test Other (Test <Alpha>)';
  const data = { rows: [regular, marked], corrections: [carry, marked], views: ['crew'], me: { can_enter: true } };
  const NG = { rows: new Map(), periods: new Map(), corrections: new Map(), fetched: [] };
  const S = { from: '2026-12-05', to: '2026-12-18', region: 'CA', view: 'crew', work: 'all' };
  const run = new Function('C', 'h', 'sb', 'NG', 'S', 'INAPP', 'DEMO', 'activeView', 'workNow', 'crewCovered', 'crewSize',
    ['crewOn', 'crewShown', 'crewPeriodOverlaps', 'crewCorrectionsShown', 'crewCorrectionsHTML', 'crewCorrectionMark',
      'mergeRanges', 'fetchCrewBoard', 'isSetupError'].map(appFn).join('\n') +
    '\nreturn { fetchCrewBoard, crewShown, crewCorrectionMark, html: () => crewCorrectionsHTML(crewCorrectionsShown()).html || "" };');
  const make = embedded => run(C, C.h, { rpc: async () => ({ data }) }, NG, S, embedded, false, () => ({ id: S.view }),
    () => S.work, (from, to) => NG.fetched.some(f => f.from <= from && f.to >= to), () => '');
  const api = make(false);
  await api.fetchCrewBoard(S.from, S.to);
  const html = api.html();
  for (const label of ['Crew corrections · 2', 'Included in crew hours for Dec 5 - Dec 18, 2026', 'Worked Nov 20, 2026',
    '4h 15m', 'Test Other (Test &lt;Alpha&gt;)', 'Test Beta', 'href="crew-hours.html?period=2026-12-05#corrections"']) ok(html.includes(label), label);
  ok(!/private-|<Alpha>|Gamma|\bpaid\b|data-act/i.test(html), 'escaped names, no pay, edits or unrelated rows');
  eq(NG.corrections.size, 2, 'deduplicate the same shift across arrays');
  eq(C.crewTotals(api.crewShown()).worked_min, 300, 'only hours worked in this range');
  ok(!api.crewCorrectionMark(NG.rows.get('3')) && api.crewCorrectionMark(NG.rows.get('2')).html.includes('Correction'), 'mark only corrections');
  for (const fn of ['crewTr', 'crewCard', 'crewPeopleCards']) ok(appFn(fn).includes('crewCorrectionMark(l)'), fn);
  ok(appFn('renderCrewBar').includes('crewCorrectionsHTML(corrections)'), 'on the crew bar');
  ok(!make(true).html().includes('href='), 'embedded page never links out');
  NG.me = {};
  ok(api.html().includes('Crew corrections') && !api.html().includes('href='), 'read-only crew access');
  NG.me = { can_approve: true };
  ok(api.html().includes('#corrections'), 'approver link');
  for (const override of [{ region: 'NY' }, { view: 'other' }, { viewer: {} }, { q: 'nobody' }, { flaggedOnly: true },
    { work: 'pack' }, { work: 'deleaf', site: 'Site B' }, { to: '2026-12-19' }]) {
    const before = { ...S };
    Object.assign(S, override);
    eq(api.html(), '', JSON.stringify(override));
    for (const key of Object.keys(override)) S[key] = before[key];
  }
  S.q = 'alpha';
  ok(api.html().includes('Crew corrections · 1') && !api.crewShown().length, 'carry searchable independently');
  S.q = 'test other';
  ok(api.html().includes('Crew corrections · 1') && !api.crewShown().length, 'also by alternate name');
  const line = C.crewLine(carry), group = C.crewByPerson([line])[0];
  eq([line.name, group.name, C.listedName(line), C.listedName(group)], [carry.first, carry.first, carry.display_name, carry.display_name]);
  eq(C.listedName(C.crewByPerson([line, { ...line, id: 'extra', display_name: '' }])[0]), carry.first, 'only confirmed lines show both names');
  for (const fn of ['crewDayCard', 'crewEmpHTML', 'crewCard', 'crewPeopleCards']) ok(appFn(fn).includes('C.listedName('), fn);
  S.q = '';
  data.rows = [carry]; data.corrections = [];
  await api.fetchCrewBoard('2026-11-20', '2026-12-04');
  S.from = '2026-11-20'; S.to = '2026-12-04';
  eq(api.html(), '', 'the previous period does not receive the summary');
  eq(C.crewTotals(api.crewShown()).worked_min, 255, 'one original shift only');
  ok(api.crewCorrectionMark(api.crewShown()[0]).html.includes('Dec 5 - Dec 18, 2026'), 'original card identifies assigned period');
  S.from = S.to = '2026-12-18';
  ok(api.html().includes('Crew corrections · 2'), 'partial period overlap');
  data.rows = [];
  await api.fetchCrewBoard(S.from, S.to);
  eq(api.html(), '', 'refreshing an assigned period clears removed corrections');
});
// Open crew review items live outside the date-filtered board. Only synthetic data enters these stand-ins.
function crewReviewFixture(options = {}) {
  const calls = [], dom = { hoursLink: { hidden: true }, menuHours: { hidden: true }, crewReview: { hidden: true } };
  Object.defineProperty(dom.crewReview, 'textContent', {
    get() { return this.innerHTML || ''; }, set(value) { this.innerHTML = value; },
  });
  const people = [
    { company:'filifera', employee_uuid:'a', department:'Packing', name:'Payroll Alias' },
    { company:'slane', employee_uuid:'b', department:'Packing', name:'Test Gamma' },
    { company:'wtny', employee_uuid:'a', department:'Packing', name:'Test Alpha' },
  ];
  const views = [
    { id:'crew', members:[{company:'filifera',employee_uuid:'a'}, {company:'slane',employee_uuid:'b'}] },
    { id:'one', members:[{company:'filifera',employee_uuid:'a'}] },
    { id:'other', members:[{company:'slane',department:'Packing'}] },
    { id:'unrelated', members:[{company:'filifera',employee_uuid:'x'}] },
  ];
  const S = { me: { active: true, is_admin:true }, viewer: null, region:'CA', views, people, crew:'crew',
    from: '2026-12-05', to: '2026-12-18', ...options.state };
  const sb = { rpc: async (...args) => {
    calls.push(args);
    if (args[0] === 'crew_me') return { data: options.access || { can_enter: true } };
    return options.read ? options.read() : { data: [
      { kind: 'paper', company:'filifera', employee_uuid:'a', person: 'Test <Alpha>', work_date: '2026-10-12', site: 'Slane', hours: '6.500', note: 'hidden-note', photo_path: 'hidden-photo' },
      { kind: 'late', crew_only:true, person: 'Test Beta', work_date: '2026-11-03', site: 'Site B', hours: 4 },
      { kind: 'hold', company:'slane', employee_uuid:'b', person: 'Test Gamma', work_date: '2026-12-05', site: 'Site C', hours: null },
    ] };
  } };
  const api = new Function('sb', 'S', '$', 'DEMO', 'INAPP', 'C', 'h',
    'let crewRead = 0, crewReviewRows = []; const NG = {views:["crew"]}, viewer = () => resolved(S.viewer || S.me);\n' +
    ['isSetupError', 'setHTML', 'resolved', 'crewInfo', 'currentCrew', 'activeView', 'crewOn', 'crewReviewAllowed',
      'visibleCrewReview', 'renderCrewReview', 'showHoursLink'].map(appFn).join('\n') +
    '\nreturn { run:showHoursLink, paint:renderCrewReview };')(
      sb, S, id => dom[id], !!options.demo, !!options.inapp, C, C.h);
  return { ...api, calls, dom, S };
}
await acheck('missed hours show original dates, names, hours and statuses across periods for crew entry and approval accounts only', async () => {
  for (const access of [{ can_enter: true }, { can_approve: true }]) {
    const f = crewReviewFixture({ access });
    await f.run();
    eq(f.calls, [['crew_me'], ['crew_board_alerts']], 'access before scoped read');
    const el = f.dom.crewReview, html = el.innerHTML;
    ok(!el.hidden && !f.dom.menuHours.hidden && !f.dom.hoursLink.hidden, 'review and links visible');
    for (const label of ['3 shifts to review', 'Test &lt;Alpha&gt;', 'Oct 12, 2026', '6h 30m', 'Missing Gusto punch',
      'Test Beta', '4h', 'Late crew entry', 'Test Gamma', 'Hours unclear', 'Confirm hours', 'href="crew-hours.html#payReview"'])
      ok(html.includes(label), label);
    ok(!/<Alpha>|hidden-note|hidden-photo|Paid by Gusto|>0m</.test(html), 'escaped, no private details, no payment or invented zero');
    ok(!/S\.rows|GM\.|NG\.|data-act|\.note|\.photo_path/.test(appFn('renderCrewReview')), 'separate from days, edits, totals and paid cards');
  }
  ok(/class="crew-review no-print" id="crewReview" aria-label="Duplicate and missed hours to review" aria-live="polite" hidden/.test(markup), 'private section, not printed');
  for (const fn of ['openApp', 'reload', 'startPreview', 'exitPreview', 'wire']) ok(appFn(fn).includes('showHoursLink()'), fn);
});
await acheck('crew review follows the CA employee and active view across dates, including aliases and department grants', async () => {
  const f = crewReviewFixture({state:{crew:'one'}});
  await f.run();
  const html = () => f.dom.crewReview.innerHTML;
  ok(html().includes('Alpha') && html().includes('1 shift to review') && !/Beta|Gamma/.test(html()), 'roster identity, not name or site');
  f.S.crew = 'other'; f.paint();
  ok(html().includes('Gamma') && !/Alpha|Beta/.test(html()), 'other company department');
  f.S.crew = 'unrelated'; f.paint();
  ok(f.dom.crewReview.hidden && !html(), 'no names in unrelated view');
  f.S.crew = ''; f.paint();
  ok(/Alpha/.test(html()) && /Gamma/.test(html()) && !/Beta/.test(html()), 'Everyone sees Gusto alerts, crew-only stays in crew view');
  f.S.coSel = ['slane']; f.paint();
  ok(!/Alpha/.test(html()) && /Gamma/.test(html()), 'company filter');
  f.S.coSel = []; f.S.me = {active:true,views:[{id:'one'}]}; f.paint();
  ok(/Alpha/.test(html()) && !/Gamma/.test(html()), 'manager sees only granted person');
  f.S.people = f.S.people.filter(p => p.company === 'wtny'); f.paint();
  ok(!html(), 'NY namesake cannot stand in for a CA roster entry');
  eq(f.calls.length, 2, 'repaint does not refetch');
  ok(appFn('render').includes('renderCrewReview()') && appFn('enterRegion').includes('showHoursLink()'), 'wired to tabs');
});
await acheck('NY never loads crew alerts, clears CA names, and rejects delayed replies until returning to CA', async () => {
  const f = crewReviewFixture({state:{region:'NY'}});
  await f.run();
  eq(f.calls, []);
  f.S.region = 'CA'; await f.run();
  ok(!f.dom.crewReview.hidden, 'CA returns');
  f.S.region = 'NY'; await f.run();
  ok(Object.values(f.dom).every(el => el.hidden) && !f.dom.crewReview.innerHTML, 'cleared immediately');
  let finish;
  const g = crewReviewFixture({read:() => new Promise(resolve => {finish = resolve;})});
  const late = g.run(); await Promise.resolve();
  g.S.region = 'NY'; await g.run();
  finish({data:[{person:'Stale',kind:'paper',company:'filifera',employee_uuid:'a',work_date:'2026-12-02'}]});
  await late;
  ok(g.dom.crewReview.hidden && !g.dom.crewReview.innerHTML, 'delayed CA reply ignored');
  const open = appFn('openApp'), exit = appFn('exitPreview');
  ok(open.indexOf('startApp();') < open.indexOf('showHoursLink()') && exit.indexOf('S.region =') < exit.indexOf('showHoursLink()'), 'restore region before reading');
});
await acheck('crew duplicates are shown as pairs with no extra hours, pay or source details',async () => {
  const pair = {kind:'duplicate',crew_only:true,work_date:'2026-12-08',person:'Example <Test>',site:'A',clock_in:'10:10',clock_out:'17:45',
    hours:7.083,exact:true,other:{site:'B',clock_in:'10:10',clock_out:'17:45',photo_path:'hidden-photo',note:'hidden-note'}};
  const f = crewReviewFixture({read:async()=>({data:[pair,{...pair,exact:false,other:{...pair.other,clock_in:'11:05'}}]})});
  await f.run();
  const html = f.dom.crewReview.innerHTML;
  for (const s of ['Duplicate shift','Overlapping shifts','10:10 AM','11:05 AM','5:45 PM','Example &lt;Test&gt;','A / B']) ok(html.includes(s),s);
  ok(!/7\.083|7h|hidden-photo|hidden-note/.test(html),'no extra totals or private evidence');
});
await acheck('crew review stays private during demo, embedded use, manager previews, permission changes and out-of-order replies', async () => {
  for (const opt of [{ demo:true }, { inapp:true }, { state:{ viewer:{} } }, { state:{ me:null } }, { access:{ can_enter:false, can_approve:false } }]) {
    const f = crewReviewFixture(opt);
    await f.run();
    eq(f.calls, opt.access ? [['crew_me']] : []);
    ok(Object.values(f.dom).every(el => el.hidden), 'no crew links or names');
  }
  const access = { can_approve: true };
  const f = crewReviewFixture({ access });
  await f.run();
  access.can_approve = false;
  await f.run();
  ok(f.dom.crewReview.hidden && f.dom.crewReview.textContent === '', 'revocation clears names');
  let finish;
  const preview = crewReviewFixture({ read: () => new Promise(resolve => { finish = resolve; }) });
  const late = preview.run();
  await Promise.resolve();
  preview.S.viewer = {};
  await preview.run();
  finish({ data: [{ person:'Hidden', kind:'late', work_date:'2026-11-20', hours: 5 }] });
  await late;
  ok(preview.dom.crewReview.hidden && !preview.dom.crewReview.innerHTML, 'late result stays out of preview');
});
await acheck('crew review hides when empty or not installed, and a network failure leaves the review link usable', async () => {
  for (const reply of [{ data: [] }, { error: { code: 'PGRST202' } }]) {
    const f = crewReviewFixture({ read: () => reply });
    await f.run();
    ok(f.dom.crewReview.hidden && !f.dom.hoursLink.hidden, 'no stale alert');
  }
  const f = crewReviewFixture({ read: () => { throw Error('offline'); } });
  await f.run();
  ok(!f.dom.crewReview.hidden && /load missed hours/.test(f.dom.crewReview.innerHTML) && /#payReview/.test(f.dom.crewReview.innerHTML), 'failure is not an empty list');
});
// (2026-12-02) days paid by Gusto off-cycle: CA labor board lines marked gusto-missed (a day worked that no payroll paid, paid
// later on a Gusto off-cycle payroll), read through crew_board_missed() as the Gusto person they belong to, shown wherever that
// person's Gusto days show, apart from the Gusto rows and the crew lines. Made-up people only.
const GML = o => Object.assign({ id: 'm1', kind: 'gusto_missed', work_date: '2026-11-03', region: 'CA', company: 'filifera', employee_uuid: 'gm-u1',
  department: 'Cultivation Hourly', employee_name: 'Test Missed Alpha', board_name: 'Test Board Alpha', site: 'Olympic', category: 'harvest',
  clock_in: '08:00', clock_out: '17:15', break_minutes: 30, hours: 8.75, people: 1, period: '2026-11-21', note: 'Gusto pays 8 h regular + 0.75 h overtime',
  on_gusto: false }, o);
check('days paid by Gusto off-cycle: the line as read (hours only, never pay, even when sent), the check date of the payroll that paid it, their totals, the bar\'s groups and words', () => {
  const a = C.missedLine(GML({ rate: 20, total: 175, gross: 347.51, net: 306.4, pay: 1, amount: 306.4, source_id: 'gusto-missed:r1:2026-11-03', roster_id: 'r1', photo_path: 'x.jpg' }));
  eq(a, { id: 'gm:m1', work_date: '2026-11-03', company: 'filifera', employee_uuid: 'gm-u1', department: 'Cultivation Hourly', region: 'CA',
    employee_name: 'Test Missed Alpha', name: 'Test Missed Alpha', board_name: 'Test Board Alpha', site: 'Olympic', kind: 'deleaf', in: '08:00', out: '17:15',
    break_min: 30, people: 1, worked_min: 525, period: '2026-11-21', check: '2026-12-09', note: 'Gusto pays 8 h regular + 0.75 h overtime', on_gusto: false }, 'no pay kept even when sent');
  eq([C.missedLine(null), C.missedLine({ id: '', work_date: '2026-11-03' }), C.missedLine({ id: 'x', work_date: '11/3' })], [null, null, null], 'unreadable lines are dropped');
  const none = C.missedLine(GML({ company: null, employee_uuid: null, department: null, region: null, employee_name: null }));
  eq(['company', 'employee_uuid', 'department', 'region', 'name'].map(k => none[k]), [null, null, C.NO_DEPT, 'CA', 'Test Board Alpha'], 'no Gusto person (an admin\'s only): the board\'s name');
  eq([C.missedLine(GML({ employee_uuid: '' })).company, C.missedLine(GML({ company: '' })).employee_uuid], [null, null], 'a company and a person, or neither');
  eq(['Paid $25 an hour', 'About $ 300 in all', 'just a $ sign', null].map(n => C.missedLine(GML({ note: n })).note), ['', '', 'just a $ sign', ''], 'a note with a dollar figure is never shown');
  eq([C.missedLine(GML({ on_gusto: true })).on_gusto, C.missedLine(GML({ on_gusto: 'yes' })).on_gusto], [true, false]);
  eq([C.missedLine(GML({ category: 'distro' })).kind, C.missedLine(GML({ hours: 8.167 })).worked_min, C.missedLine(GML({ period: null })).check], ['pack', 490, null]);
  eq([C.missedCheck('2026-11-21'), C.fmtDay(C.missedCheck('2026-11-21')), C.missedCheck('2026-11-07'), C.missedCheck('x')], ['2026-12-09', 'Wed, Dec 9', '2026-11-25', null], 'the Wednesday after its pay period ends');
  const b = C.missedLine(GML({ id: 'm2', work_date: '2026-11-04', clock_in: '08:30', clock_out: '17:10', hours: 8.167 }));
  eq(C.crewTotals([a, b]), { lines: 2, people: 1, days: 2, worked_min: 1015 }, 'their own totals');
  eq([C.missedDaysText(['2026-11-04', '2026-11-03']), C.missedDaysText(['2026-11-03']), C.missedDaysText(['2026-11-03', '2026-11-04', '2026-11-05']),
      C.missedDaysText(['2026-11-03', '2026-11-04', '2026-11-05', '2026-11-12']), C.missedDaysText([])],
    ['Tue Nov 3 and Wed Nov 4', 'Tue Nov 3', 'Tue Nov 3, Wed Nov 4 and Thu Nov 5', '4 days from Nov 3 to Nov 12', '']);
  const bar = o => C.missedBar([a, b], o);
  eq(bar({ from: '2026-11-21', to: '2026-12-04', today: '2026-12-02' }), [{ name: 'Test Missed Alpha', check: '2026-12-09', days: ['2026-11-03', '2026-11-04'], worked_min: 1015, from: '2026-11-03', to: '2026-11-04' }],
    'one person: their days, hours and check date');
  eq([bar({ from: '2026-11-21', to: '2026-12-04', today: '2026-12-23' }).length, bar({ from: '2026-11-21', to: '2026-12-04', today: '2026-12-24' }).length], [1, 0], 'until the check date is 14 days past');
  eq([bar({ from: '2026-10-24', to: '2026-11-06', today: '2026-12-02' }).length, bar({ from: '2026-11-04', to: '2026-11-17', today: '2026-12-02' }).length], [0, 1], 'only while one of the days is off screen');
  const other = C.missedLine(GML({ id: 'm3', employee_uuid: 'gm-u2', employee_name: 'Test Missed Bravo', period: '2026-11-07' }));
  eq(C.missedBar([a, b, other], { from: '2026-11-21', to: '2026-12-04', today: '2026-12-02' }).map(g => [g.name, g.check]), [['Test Missed Alpha', '2026-12-09'], ['Test Missed Bravo', '2026-11-25']],
    'one entry per person and check date, the latest check first');
  eq(C.missedBar([none], { from: '2026-11-21', to: '2026-12-04', today: '2026-12-02' }).map(g => g.name), ['Test Board Alpha'], 'a line with no Gusto person by its name');
  eq(C.MISSED_BAR_DAYS, 14);
});
check('days paid by Gusto off-cycle go wherever that person\'s Gusto days go (a view holding the person or their department, a grant, Everyone), never with Flagged only or in New York; the deleaf crew\'s buttons and the crew grouping helpers place them', () => {
  const a = C.missedLine(GML()), b = C.missedLine(GML({ id: 'm2', work_date: '2026-11-04', hours: 8.167 })), none = C.missedLine(GML({ id: 'm9', company: null, employee_uuid: null, department: null, employee_name: null }));
  const V = members => ({ id: 'v', label: 'V', members });
  const keys = (ls, f) => C.filterRows(ls, f).map(l => l.id);
  eq(keys([a, b, none], {}), ['gm:m1', 'gm:m2', 'gm:m9'], 'Everyone (as the server answered an admin)');
  eq(keys([a, b, none], { view: V([{ company: 'filifera', employee_uuid: 'gm-u1' }]) }), ['gm:m1', 'gm:m2'], 'a view with the person; never a line with no Gusto person');
  eq(keys([a, b, none], { view: V([{ company: 'filifera', department: 'Cultivation Hourly' }]) }), ['gm:m1', 'gm:m2'], 'a view with their department');
  eq(keys([a, b, none], { view: V([{ company: 'filifera', employee_uuid: 'someone-else' }, { company: 'slane', department: 'Cultivation Hourly' }]) }), [], 'a view without them');
  const MGRV = (views, grants) => ({ active: true, is_admin: false, grants: grants || [], views: views.map(V) });
  eq(keys([a, b], { viewer: MGRV([[{ company: 'filifera', employee_uuid: 'gm-u1' }]]) }), ['gm:m1', 'gm:m2'], 'a previewed manager whose view has them');
  eq(keys([a, b], { viewer: MGRV([], [{ company: 'filifera', department: 'Cultivation Hourly' }]) }), ['gm:m1', 'gm:m2'], 'a department grant');
  eq(keys([a, b], { viewer: MGRV([[{ company: 'slane', employee_uuid: 'gm-u1' }]]) }), [], 'the same uuid at another company is someone else');
  eq(keys([a, b, none], { viewer: MGRV([[{ company: 'filifera', department: 'Cultivation Hourly' }]]) }), ['gm:m1', 'gm:m2'], 'a line with no Gusto person is never a manager\'s');
  eq(keys([a, b, none], { viewer: { active: true, is_admin: true } }), ['gm:m1', 'gm:m2', 'gm:m9'], 'an admin');
  eq([keys([a], { region: 'NY' }), keys([a], { flaggedOnly: true }), keys([a], { search: 'missed alp' }), keys([a], { search: 'zulu' }), keys([a], { companies: ['slane'] }), keys([a], { department: 'Trim' })],
    [[], [], ['gm:m1'], [], [], []], 'New York, Flagged only, the search, the company chips and the department box');
  eq(keys([a, b], { from: '2026-11-04', to: '2026-11-30' }), ['gm:m2'], 'the dates');
  eq([C.crewFilter([a, b], { work: 'deleaf', site: 'Olympic' }).map(l => l.id), C.crewFilter([a, b], { work: 'pack' }), C.crewFilter([a, b], { work: 'deleaf', site: 'Slane' })],
    [['gm:m2', 'gm:m1'], [], []], "the deleaf crew's buttons go by the board's work and place, newest day first");
  const days = C.crewDays([{ date: '2026-11-05', rows: [1], totals: {} }], C.crewByDay([a, b]));
  eq(days.map(x => [x.date, x.rows.length]), [['2026-11-05', 1], ['2026-11-04', 0], ['2026-11-03', 0]], 'a date with only these days gets its own section');
  eq(C.crewByPerson([b, a]).map(p => [p.name, p.lines.map(l => l.id)]), [['Test Missed Alpha', ['gm:m1', 'gm:m2']]], 'one card per person, days oldest first');
});
check('days paid by Gusto off-cycle on the page: read with the days and the bar\'s last 93 days (never throws; a server without the function shows nothing), in every tab, Everyone and on phones as a dashed card with a Paid by Gusto off-cycle pill, never in the Gusto rows, their totals, flags, OT, Edit, Move, + Add time or the CSV', () => {
  const app = block('ts-app');
  ok(/const mz = fetchMissedDays\(from, to\);/.test(appFn('fetchDays')) && /await mz;/.test(appFn('fetchDays')), 'with the days');
  const f = appFn('fetchMissedDays');
  ok(/sb\.rpc\('crew_board_missed', \{ p_from: r\.from, p_to: r\.to \}\)/.test(f) && /GM\.state = isSetupError\(e\) \? 'missing'/.test(f) && /\} catch \(e\) \{/.test(f), 'the read, and a server without it shows nothing');
  ok(!/S\.rows|loadErr|toast|throw new/.test(f), 'never in the Gusto rows, never an error on the page, never thrown out');
  ok(/MISSED_BACK = 92/.test(app) && /C\.daysBetween\(a, b\) <= 400/.test(f), "the bar's last 93 days, in the range's read when they fit in one");
  const mt = appFn('missedTab');
  ok(/const fv = filterViewer\(\);/.test(mt) && /\{ region: S\.region, viewer: fv, view: activeView\(\) \}/.test(mt), "the board's own view and viewer filters (a preview sees what that sign-in sees)");
  ok(/l\.company \|\| !fv \|\| fv\.is_admin/.test(mt), "a line with no Gusto person: an admin's only, never a preview's");
  ok(!/crewOn/.test(mt + appFn('missedBase') + appFn('missedShown')), 'in every tab, not only the crew views');
  ok(/companies: S\.coSel, department: S\.dept, search: S\.q, flaggedOnly: S\.flaggedOnly/.test(appFn('missedShown')) && /work: w, site: w === 'deleaf' \? S\.site : ''/.test(appFn('missedShown')), "and the board's other filters");
  const rc = appFn('renderContent');
  ok(/const gm = missedShown\(\);/.test(rc) && /if \(rows\.length \|\| crew\.length \|\| gm\.length\) \{/.test(rc), 'a range with only these days still draws');
  ok(/const gmAll = missedBase\(\)\.length;/.test(rc) && /' paid by Gusto off-cycle'/.test(rc), 'filters that hide only these days offer Clear filters');
  const each = { flatDayView: /gmDayCard\(od\.get\(d\.date\)\)/, flatEmpView: /gmEmpHTML\(gm\)/, phoneFlatDay: /gmDayCards\(od\.get\(d\.date\)\)/, phoneFlatEmp: /gmPeopleCards\(gm\)/,
    dayView: /gmDayCard\(od\.get\(d\.date\), true\)/, empView: /gmEmpHTML\(gm, true\)/, phoneDay: /gmDayCards\(od\.get\(d\.date\), true\)/, phoneEmp: /gmPeopleCards\(gm, true\)/ };
  for (const [fn, re] of Object.entries(each)) ok(re.test(appFn(fn)), fn + ' draws them');
  for (const fn of ['dayView', 'flatDayView', 'phoneDay', 'phoneFlatDay']) ok(/C\.crewDays\(/.test(appFn(fn)), fn + ': a date with only these days gets its own section');
  ok(/const GM_PILL = 'Paid by Gusto off-cycle';/.test(app), 'the pill');
  for (const fn of ['gmDayCard', 'gmEmpHTML', 'gmCard', 'gmDayCards', 'gmPeopleCards', 'renderMissedBar']) ok(/GM_PILL/.test(appFn(fn)), fn + ' carries the pill');
  const cards = ['gmDayCard', 'gmEmpHTML', 'gmCard', 'gmDayCards', 'gmPeopleCards', 'gmTr', 'gmNoteRow', 'gmNoteP'].map(appFn).join('\n');
  ok(!/data-act|edit-day|place-move|place-ok|flagsCell|flagPills|otCell|otSum|editCell|statLine|canEditRow|addDayBtn|addPersonBtn|C\.totals|groupBy(Day|Employee)|flatBy(Day|Person)/.test(cards), 'no Edit, Move, flags, OT, Gusto totals or + Add time on them');
  ok(!/\brate\b|\btotal\b|\$\d|gross|\bnet\b|pay_rate|default_rate/.test(cards), 'hours only, never pay');
  ok(/<span class="gm-dup">\$\{GM_TWICE\}<\/span>/.test(appFn('gmNoteRow')) && /const GM_TWICE = "Gusto's time tracking has this day too: check it isn't paid twice\.";/.test(app), 'a day Gusto has too says to check it is not paid twice');
  ok(!/coName/.test(appFn('gmDayCard') + appFn('gmTr')) && /const gmCo = l => l\.company \? coName\(l\.company\) : 'No Gusto match';/.test(app), 'a company only where co asks for it (Everyone)');
  const ex = appFn('exportCsv');
  ok(/The days paid by Gusto off-cycle aren\\'t in the file/.test(ex) && /crewN \|\| gmN \? 'Nothing from Gusto to export\.'/.test(ex) && /const rows = shownRows\(baseRows\(\)\);/.test(ex), 'the CSV is the Gusto rows only, and says these days are not in it');
  ok(/\.card\.gm-card\{border-style:dashed/.test(src) && /\.gm-pill\{[^}]*border:1px solid /.test(src) && /\.ng-pill\{[^}]*border:1px dashed /.test(src), "a dashed card and a solid pill (the crew's pill is dashed)");
  ok(/if \(!DEMO && GM\.state !== 'missing' && !missedCovered\(from, to\)\) fetchMissedDays\(from, to\)/.test(appFn('setRange')), 'a range already loaded asks again');
  ok(/if \(GM\.state === 'missing'\) GM\.state = 'off';/.test(appFn('reload')) && /GM\.fetched = \[\];/.test(appFn('reload')), 'a reload asks again (the SQL may have been applied since)');
  ok(/C\.crewFilter\(missedBase\(\), \{ work: 'deleaf' \}\)/.test(appFn('workSitesNow')), "their places are offered on the deleaf crew's buttons");
  // the bar above the board
  ok(/renderMissedBar\(\);/.test(appFn('render')) && /<div class="gmbar" id="missedBar" role="region" aria-label="Days paid by Gusto off-cycle" hidden><\/div>/.test(markup), 'the bar above the board');
  const mb = appFn('renderMissedBar');
  ok(/C\.missedBar\(missedTab\(\), \{ from: S\.from, to: S\.to, today: C\.todayLA\(\) \}\)/.test(mb), 'every such day the tab shows, outside the dates on screen');
  ok(/!missedCovered\(S\.from, S\.to\)/.test(mb) && /Couldn't read the days paid by Gusto off-cycle for these dates\./.test(mb) && /data-act="reload"/.test(mb), 'a failed read says so');
  ok(/data-act="gm-show" data-from="\$\{g\.from\}" data-to="\$\{g\.to\}"/.test(mb) && /case 'gm-show': showMissed\(d\.from, d\.to\); break;/.test(app), 'Show');
  const sm = appFn('showMissed');
  ok(/C\.clampRange\(from, to, CUSTOM_MAX_DAYS\)/.test(sm) && /\$\('fromIn'\)\.value = r\.from; \$\('toIn'\)\.value = r\.to;/.test(sm) && /setRange\(r\.from, r\.to, 'custom'/.test(sm), 'Show: a Custom range over those days, in the date fields');
  // the demo
  ok(Array.isArray(demo.missed) && demo.missed.length === 2, 'two made-up days');
  const ml = demo.missed.map(C.missedLine);
  ok(ml.every(l => l && l.company && l.work_date < demo.today && l.check > demo.today), 'readable, worked before today, paid with a check still ahead');
  ok(ml.every(l => D.NAMES.includes(l.name)), 'a made-up person');
  const caViews = C.normViews(demo.views).filter(v => v.members.every(m => m.company !== 'wtny'));
  ok(ml.every(l => caViews.some(v => C.viewHas(v, l.company, l.employee_uuid, l.department))), 'their person is in a California demo view');
  ok(ml.every(l => !demo.rows.some(r => r.company === l.company && r.employee_uuid === l.employee_uuid && r.work_date === l.work_date)), 'no Gusto day on those days');
  ok(ml.every(l => l.work_date < C.presetRange('lastperiod', demo.today).from), 'before the dates the page opens on, so the bar names them');
  ok(/GM\.rows = new Map\(\(d\.missed \|\| \[\]\)\.map\(C\.missedLine\)/.test(appFn('loadDemo')), 'the demo page loads them');
  ok(!/<select/i.test(src), 'no <select>');
});
await acheck('days paid by Gusto off-cycle, the read run with stand-ins: one read with the bar\'s last 93 days when they fit in one (else two), the range replaced and the rest kept, a server without the function shows nothing and is not asked again, another failure keeps what was loaded, nothing ever thrown', async () => {
  const run = async (o) => {
    const calls = [];
    const sb = { rpc: async (fn, args) => { calls.push([fn, args]); const r = o.res(args); if (r instanceof Error) throw r; return r; } };
    const GM = { rows: new Map(o.had || []), state: o.state || 'off', fetched: o.fetched || [] };
    const CC = Object.assign(Object.create(C), { todayLA: () => '2026-12-02' });
    const f = new Function('sb', 'GM', 'DEMO', 'console', 'C', 'MISSED_BACK',
      appFn('isSetupError') + appFn('mergeRanges') + appFn('missedWindow') + appFn('fetchMissedDays') + '\nreturn fetchMissedDays;')(sb, GM, false, { warn: () => {} }, CC, 92);
    await f(o.from || '2026-11-21', o.to || '2026-12-04');
    return { GM, calls };
  };
  const row = (id, d) => GML({ id, work_date: d });
  const ok1 = await run({ res: () => ({ data: [row('a', '2026-11-03'), row('b', '2026-11-04'), { id: 'bad' }], error: null }),
    had: [['gm:old', C.missedLine(row('old', '2026-11-10'))], ['gm:far', C.missedLine(row('far', '2026-06-01'))]] });
  eq(ok1.calls, [['crew_board_missed', { p_from: '2026-09-01', p_to: '2026-12-04' }]], 'one read: the last 93 days through the end of the range');
  eq([ok1.GM.state, [...ok1.GM.rows.keys()].sort(), ok1.GM.fetched], ['ok', ['gm:a', 'gm:b', 'gm:far'], [{ from: '2026-09-01', to: '2026-12-04' }]], 'the range replaced, other days kept, an unreadable line dropped');
  const far = await run({ from: '2025-01-01', to: '2025-01-14', res: () => ({ data: [], error: null }) });
  eq(far.calls.map(c => c[1]), [{ p_from: '2025-01-01', p_to: '2025-01-14' }, { p_from: '2026-09-01', p_to: '2026-12-02' }], 'a range far back: two reads, never one over 400 days');
  for (const err of [{ code: 'PGRST202', message: 'Could not find the function public.crew_board_missed(p_from, p_to) in the schema cache' }, { code: '42883', message: 'function public.crew_board_missed(date, date) does not exist' }]) {
    const m = await run({ res: () => ({ data: null, error: err }) });
    eq([m.GM.state, m.GM.rows.size, m.GM.fetched], ['missing', 0, []], err.code + ': nothing shows, no error');
  }
  eq((await run({ state: 'missing', res: () => ({ data: [], error: null }) })).calls, [], 'missing: not asked again until a reload');
  eq((await run({ res: () => ({ data: null, error: { code: '57014', message: 'timeout' } }) })).GM.state, 'error', 'another failure before any read: error');
  const kept = await run({ state: 'ok', had: [['gm:x', C.missedLine(row('x', '2026-11-03'))]], res: () => new Error('network down') });
  eq([kept.GM.state, [...kept.GM.rows.keys()], kept.GM.fetched], ['ok', ['gm:x'], []], 'after a good read, a thrown failure keeps what was loaded and covers nothing');
});
check('supabase/crew-board-missed.sql: a definer read for Timesheet sign-ins only, the ts_days rule (ts_can_view) per line, hours only, the board\'s gusto-missed lines and nothing of the crew\'s; its verify rolls back', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'supabase', 'crew-board-missed.sql'), 'utf8'), code = sql.replace(/--[^\n]*/g, '');
  ok(/create or replace function public\.crew_board_missed\(p_from date, p_to date\) returns jsonb\s+language plpgsql stable security definer set search_path = public/.test(code), 'a stable definer with search_path=public');
  ok(/revoke all on function public\.crew_board_missed\(date, date\) from public, anon;/.test(code) && /grant execute on function public\.crew_board_missed\(date, date\) to authenticated;/.test(code), 'signed-in only');
  ok(/notify pgrst, 'reload schema';/.test(code), 'PostgREST sees it at once');
  ok(/a\.email = public\.ts_my_email\(\) and a\.active/.test(code) && /public\.ts_can_view\(g\.company, coalesce\(g\.department, 'No department'\), g\.employee_uuid\)/.test(code), 'a Timesheet sign-in, and the ts_days rule per line');
  ok(!/is_staff/.test(code), 'never is_staff alone');
  ok(/s\.source_id like 'gusto-missed:%'/.test(code) && /coalesce\(s\.company, ''\) <> 'WTNY'/.test(code) && /bad_range/.test(code), 'the gusto-missed lines of California, a bounded range');
  ok(/public\.crew_name_key\(/.test(code) && /c\.region = 'CA'/.test(code) && /where m\.n = 1\) g on true/.test(code) && !/n_active/.test(code), 'exactly one Gusto person (active or not) by the roster name or alias, else none');
  const obj = code.slice(code.indexOf('jsonb_build_object('), code.indexOf('order by s.work_date'));
  ok(obj.length > 200 && !/'(rate|total|roster_id|source_id|photo_path|entered_by|entered_via|updated_by|pay|gross|net)'/.test(obj), 'hours only: no pay or board ids in what it returns');
  ok(/'note', case when s\.note ~ '\[\$\]\[\[:space:\]\]\*\[0-9\]' then null/.test(code), 'a note with a dollar figure comes back null');
  ok(!/@wizardtrees\.com/.test(sql) && !/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(sql), 'no emails or ids (the repo is public)');
  ok(!/crew_row_is_crew\(|function public\.crew_board\(|alter table|create policy|drop /i.test(code), 'crew_board, the crew rule, the tables and their policies stay as they are');
  const vf = fs.readFileSync(path.join(ROOT, 'supabase', 'crew-board-missed-verify.sql'), 'utf8');
  ok(/^begin;$/m.test(vf) && /^rollback;\s*$/m.test(vf) && !/^commit;/m.test(vf), 'the verify is one transaction that rolls back');
  ok(['B1 anon', 'B2 a stranger', 'E1 admin', 'M1 a view with the person', 'M3 a view with the person', 'M4 a view holding someone else', 'M5 a department grant', 'E2 hours only',
    'E4 L2', 'E14 a range that ends before it starts', 'X1 crew_board answers the same'].every(t => vf.includes(t)),
    'it proves anon, a stranger, the admin, a manager by person, department and grant, another view, no pay keys, the $ note, bad_range and crew_board unchanged');
  ok(!(vf.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || []).some(u => !/^e1e1e1e1-/i.test(u)), 'only its own made-up ids');
  ok((vf.match(/[a-z0-9.-]+@wizardtrees\.com/gi) || []).every(e => /^(gianni|automation)@wizardtrees\.com$/i.test(e)), 'only the two sign-ins the harness needs');
});
// (2026-11-28) Move to <job> and Job is right ask first: a box says whose shift, what the press changes and how to take it
// back; Cancel has the focus; its yes runs the same placeMoveOne / placeOkOne
check('are you sure: Move and Job is right open a box first that says what the press does; Cancel has the focus, Escape and a press outside cancel; the yes runs the same move or check', () => {
  const app = block('ts-app');
  ok(/<div id="askPanel" class="overlay no-print" hidden>\s*<div class="sheet" role="alertdialog" aria-modal="true" aria-labelledby="askTitle" aria-describedby="askWhat">/.test(markup), 'the box, never printed');
  ok(/case 'ask-yes': askYes\(\); break;/.test(app) && /case 'ask-no': askClose\(true\); break;/.test(app), 'yes and Cancel');
  ok(/if \(!\$\('askPanel'\)\.hidden\) \{ askClose\(true\); return; \}/.test(app), 'Escape cancels');
  ok(/if \(e\.target === \$\('askPanel'\)\) \{ e\.preventDefault\(\); askClose\(true\); \}/.test(app), 'a press outside cancels (the focus stays on the button it goes back to)');
  ok(/if \(a\.kind === 'move'\) placeMoveOne\(a\.k, a\.s, a\.to\); else placeOkOne\(a\.k, a\.s\);/.test(appFn('askYes')), 'the yes runs the press as before');
  // (review 2026-11-28) a second tap of the same press is never a yes; a shift changed while the box was open is refused
  ok(/Date\.now\(\) - ASK\.at < ASK_GAP\) return;/.test(appFn('askYes')) && /const ASK_GAP = 500;/.test(app), 'a second tap within half a second does nothing');
  ok(/askSeen\(raw, x\) === ASK\.seen/.test(appFn('askYes')) && /This shift changed while this box was open\. Check it again\./.test(appFn('askYes')), 'the yes only for the shift the box described');
  ok(/seen: askSeen\(raw, x\)/.test(appFn('askPlace')) && /C\.dayStamp\(raw, editsFor\(raw\.id\)\)/.test(app), 'what the box was built on: the day stamp, the job and the look');
  ok(/kind === 'move' && raw && !canEditRow\(raw\)\) \{ toast\("Couldn't move it: " \+ noEditMsg\(raw\)\); render\(\); return; \}/.test(appFn('askPlace')), 'past the window: the real reason, and the stale button goes');
  ok(/querySelector\('\[data-act="ask-no"\]'\)\.focus\(/.test(appFn('askPlace')), 'Cancel has the focus');
  ok(!/case 'place-move': placeMoveOne|case 'place-ok': placeOkOne/.test(app), 'no press goes without the box');
  // the words, run as written with stand-ins
  const ctx = { today: '2026-10-07', now: NOW_N, who: { email: 'boss@wizardtrees.com', is_admin: true }, open: true };
  const raw = Object.assign(edRow([PS('Deleaf/Harvest', PL('Slane', 'named'))]), { employee_name: 'Mulberry Fiddlesticks' });
  const idx = new Map([[raw.id, C.placeLooks(raw, raw, [], CJOBS, ctx)]]);
  const code = [...['askLook', 'askHTML'].map(appFn), 'return { askLook, askHTML };'].join('\n');
  const P = new Function('C', 'h', 'S', 'placeIdx', 'canEditRow', 'dismissOn', 'rowRegion', 'EDIT_PROVEN', code)(C, C.h, { rows: new Map([[raw.id, raw]]) }, idx, () => true, () => true, () => 'CA', { job: true, nyJob: false });
  const x = P.askLook('move', raw.id, 's1', 'c-sla');
  ok(!!x, 'the move is offered');
  eq(P.askLook('move', raw.id, 's1', 'c-fil'), null, 'a move the board no longer offers: no box');
  eq(P.askLook('ok', raw.id, 'nope', ''), null, 'a shift gone: no box');
  const mv = P.askHTML('move', raw, x), mt = String(mv.body).replace(/<[^>]+>/g, '');
  eq([mv.title, mv.yes], ['Move this shift to Deleaf/Harvest - Slane?', 'Move to Deleaf/Harvest - Slane']);
  for (const want of ['Mulberry Fiddlesticks', "It changes this shift's job in Gusto from Deleaf/Harvest to Deleaf/Harvest - Slane.", 'The hours and breaks stay the same.', 'It goes to Gusto ', 'with the reason "Clocked in at Slane"', 'Only move it if they really did Deleaf/Harvest - Slane work. If Deleaf/Harvest is right, press Cancel, then Job is right.', 'To change it back later, open Edit and pick Deleaf/Harvest again.'])
    ok(mt.replace(/\s+/g, ' ').includes(want), 'move: ' + want);
  const held = new Function('C', 'h', 'S', 'placeIdx', 'canEditRow', 'dismissOn', 'rowRegion', 'EDIT_PROVEN', code)(C, C.h, { rows: new Map([[raw.id, raw]]) }, idx, () => true, () => true, () => 'CA', { job: false });
  ok(String(held.askHTML('move', raw, x).body).includes('It waits for the first job run Gianni watches, then goes to Gusto'), 'held: it says it waits');
  const okx = P.askLook('ok', raw.id, 's1', '');
  const ob = P.askHTML('ok', raw, okx), ot = String(ob.body).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  eq([ob.title, ob.yes], ['Keep Deleaf/Harvest on this shift?', 'Yes, Deleaf/Harvest is right']);
  for (const want of ["It marks this shift's Job vs place warning as checked, for everyone.", 'Nothing changes in Gusto. The shift stays on Deleaf/Harvest.', 'Only press it if they really did Deleaf/Harvest work at Slane.', 'You can Undo it from the row afterwards.'])
    ok(ot.includes(want), 'Job is right: ' + want);
  // clocked in at one site and out at another: the whole shift, or split it in Gusto
  const two = Object.assign(edRow([PS('Deleaf/Harvest - Slane', PL('Slane', 'named', 'in', 'Olympic'))]), { employee_name: 'Mulberry Fiddlesticks' });
  const idx2 = new Map([[two.id, C.placeLooks(two, two, [], CJOBS, ctx)]]);
  const P2 = new Function('C', 'h', 'S', 'placeIdx', 'canEditRow', 'dismissOn', 'rowRegion', 'EDIT_PROVEN', code)(C, C.h, { rows: new Map([[two.id, two]]) }, idx2, () => true, () => true, () => 'CA', { job: true });
  const x2 = P2.askLook('ok', two.id, 's1', '');
  ok(!!x2 && x2.look.kind === 'changed', 'the clocked-out-elsewhere kind');
  const t2 = String(P2.askHTML('ok', two, x2).body).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  ok(t2.includes('Only press it if the whole shift, from Slane to Olympic, was Deleaf/Harvest - Slane work. If not, press Cancel and split the shift in Gusto.'), 'changed: ' + t2);
  ok(!/Diana|Norma/.test(appFn('askHTML') + appFn('askPlace')), 'no names in the words');
});
await acheck('before ts-flag-dismissals.sql is applied: a missing table (PostgREST cannot find it, or a 404) turns Job is right off with no error; another failure keeps what was loaded; the checks load with the days and each day read again', async () => {
  const app = block('ts-app');
  const colsLine = app.match(/\n  const DISMISS_COLS = [^\n]*\n/)[0];
  const run = async (o) => {
    const calls = [];
    const q = { select(c) { calls.push(['select', c]); return q; }, gte(k, v) { calls.push(['gte', k, v]); return q; }, lte(k, v) { calls.push(['lte', k, v]); return q; },
      is(k, v) { calls.push(['is', k, v]); return q; }, order(k) { calls.push(['order', k]); return q; }, range(a, b) { calls.push(['range', a, b]); return Promise.resolve(o.res); } };
    const sb = { from(t) { calls.push(['from', t]); return q; } };
    const S = { dismissals: new Map(o.had || []), dismissState: o.state || 'off', dismissGen: 0, dismissTouched: new Map() };
    const f = new Function('sb', 'S', 'DEMO', 'console', 'dismissChanged', appFn('isSetupError') + colsLine + appFn('fetchDismissals') + '\nreturn fetchDismissals;')(sb, S, false, { warn: () => {} }, () => {});
    const got = await f('2026-10-01', '2026-10-14');
    return { got, S, calls };
  };
  // (review 2026-11-20) a read still on its way when Job is right or Undo saved never takes that back
  {
    let release;
    const held = new Promise(res => { release = res; });
    const q = { select() { return q; }, gte() { return q; }, lte() { return q; }, is() { return q; }, order() { return q; }, range() { return held; } };
    const S = { dismissals: new Map([['u1', DZ({ id: 'u1', shift_id: 's3' })]]), dismissState: 'ok', dismissGen: 0, dismissTouched: new Map() };
    const f = new Function('sb', 'S', 'DEMO', 'console', 'dismissChanged', appFn('isSetupError') + colsLine + appFn('fetchDismissals') + '\nreturn fetchDismissals;')({ from: () => q }, S, false, { warn: () => {} }, () => {});
    const reading = f('2026-10-06', '2026-10-06');
    // meanwhile: Job is right on s1 saves n9, and Undo of u1 saves (as runDismiss records them)
    const touch = d => { S.dismissals.set(d.id, d); S.dismissTouched.set(d.id, ++S.dismissGen); };
    touch(DZ({ id: 'n9' })); touch(DZ({ id: 'u1', shift_id: 's3', undone_by: 'lead@wizardtrees.com', undone_at: '2026-10-07T18:00:00Z' }));
    release({ data: [DZ({ id: 'u1', shift_id: 's3' }), DZ({ id: 'o2', shift_id: 's4' })], error: null });   // read before both saved
    eq(await reading, true);
    eq([[...S.dismissals.keys()].sort(), !!S.dismissals.get('n9'), S.dismissals.get('u1').undone_at], [['n9', 'o2', 'u1'], true, '2026-10-07T18:00:00Z'], 'the new check stays, the undone one stays undone, the rest is the read\'s');
    // a read begun after the saves is the server's word again
    const q2 = { select() { return q2; }, gte() { return q2; }, lte() { return q2; }, is() { return q2; }, order() { return q2; }, range: () => Promise.resolve({ data: [DZ({ id: 'n9' })], error: null }) };
    const f2 = new Function('sb', 'S', 'DEMO', 'console', 'dismissChanged', appFn('isSetupError') + colsLine + appFn('fetchDismissals') + '\nreturn fetchDismissals;')({ from: () => q2 }, S, false, { warn: () => {} }, () => {});
    await f2('2026-10-06', '2026-10-06');
    eq([...S.dismissals.keys()], ['n9'], 'a later read: the server\'s rows only');
  }
  const ok1 = await run({ res: { data: [DZ({ id: 'n1' })], error: null, status: 200 }, had: [['old', DZ({ id: 'old' })], ['far', DZ({ id: 'far', work_date: '2026-09-01' })]] });
  eq([ok1.got, ok1.S.dismissState, [...ok1.S.dismissals.keys()].sort()], [true, 'ok', ['far', 'n1']], 'read: the range replaced, other days kept');
  eq(ok1.calls, [['from', 'ts_flag_dismissals'], ['select', 'id,day_id,company,employee_uuid,work_date,shift_id,code,job,place,reason,dismissed_by,dismissed_at,undone_at'],
    ['gte', 'work_date', '2026-10-01'], ['lte', 'work_date', '2026-10-14'], ['is', 'undone_at', null], ['order', 'dismissed_at'], ['order', 'id'], ['range', 0, 999]], 'one select of the needed columns, the dates on screen, still standing');
  for (const err of [{ code: 'PGRST205', message: "Could not find the table 'public.ts_flag_dismissals' in the schema cache" }, { code: '42P01', message: 'relation "public.ts_flag_dismissals" does not exist' }]) {
    const m = await run({ res: { data: null, error: err, status: 404 } });
    eq([m.got, m.S.dismissState, m.S.dismissals.size], [false, 'missing', 0], err.code + ': missing, no error');
  }
  eq((await run({ res: { data: null, error: { code: '', message: 'Not Found' }, status: 404 } })).S.dismissState, 'missing', 'a bare 404: missing');
  eq((await run({ res: { data: null, error: { code: '57014', message: 'timeout' }, status: 500 } })).S.dismissState, 'error', 'another failure before any read: error (no buttons, the board as before)');
  const kept = await run({ res: { data: null, error: { code: '57014', message: 'timeout' }, status: 500 }, state: 'ok', had: [['x', DZ({ id: 'x' })]] });
  eq([kept.S.dismissState, [...kept.S.dismissals.keys()]], ['ok', ['x']], 'after a good read: what was loaded stays');
  const gone = await run({ res: { data: [], error: null }, state: 'missing' });
  eq([gone.got, gone.calls], [false, []], 'missing: never asked again until a reload');
  const fd = appFn('fetchDismissals');
  ok(!/loadErr|throw new|toast/.test(fd.replace(/throw Object\.assign\(res\.error, \{ status: res\.status \}\);/, '')) && /\} catch \(e\) \{/.test(fd), 'never throws out, never shows an error');
  ok(/const dz = fetchDismissals\(from, to\);/.test(appFn('fetchDays')) && /await dz;/.test(appFn('fetchDays')), 'with the days (beside their changes)');
  ok(/const dz = date \? fetchDismissals\(date, date\) : null;/.test(appFn('refreshDay')), 'and each day read again (before a move, after a check)');
  ok(/if \(S\.dismissState === 'missing'\) S\.dismissState = 'off';/.test(appFn('reload')), 'a reload tries again');
  ok(/S\.dismissals = new Map\(\); S\.dismissState = 'ok'; dismissChanged\(\);/.test(appFn('loadDemo')), 'the demo starts with none');
  ok(/function dismissOn\(\) \{ return !!S\.me && \(DEMO \|\| S\.dismissState === 'ok'\); \}/.test(app), 'the buttons only once read');
  // live: the server's functions, by their names and arguments; a server without them says so in plain words
  const rd = appFn('runDismiss');
  ok(/S\.dismissals\.set\(data\.id, data\); S\.dismissTouched\.set\(data\.id, \+\+S\.dismissGen\);/.test(rd), 'each save is recorded for the reads on their way');
  ok(/dismissGen: 0, dismissTouched: new Map\(\),/.test(app), 'from none');
  ok(/sb\.rpc\('ts_flag_dismiss', \{ p_day_id: op\.raw\.id, p_shift_id: String\(op\.sid\), p_code: 'job_place', p_reason: null \}\)/.test(rd) && /sb\.rpc\('ts_flag_undismiss', \{ p_id: op\.id \}\)/.test(rd), 'ts_flag_dismiss and ts_flag_undismiss');
  ok(/Ask Gianni to apply supabase\/ts-flag-dismissals\.sql/.test(rd), 'not set up yet: plain words');
});
// supabase/ts-flag-dismissals.sql, when it is in this checkout: the page calls its functions by their names and arguments,
// and the demo twin refuses in its words
const SQL_DISMISS = (() => { try { return fs.readFileSync(path.join(ROOT, 'supabase', 'ts-flag-dismissals.sql'), 'utf8'); } catch { return ''; } })();
check('ts-flag-dismissals.sql (when present): the functions the page calls, the columns it reads, the place stored as Postgres writes the jsonb, and the refusals in the twin\'s words', () => {
  if (!SQL_DISMISS) { console.log('          (skipped: no supabase/ts-flag-dismissals.sql in this checkout)'); return true; }
  ok(/function public\.ts_flag_dismiss\(p_day_id text, p_shift_id text, p_code text, p_reason text default null\)\s*returns jsonb/.test(SQL_DISMISS), 'ts_flag_dismiss(p_day_id, p_shift_id, p_code, p_reason)');
  ok(/function public\.ts_flag_undismiss\(p_id uuid\)\s*returns jsonb/.test(SQL_DISMISS), 'ts_flag_undismiss(p_id)');
  for (const col of block('ts-app').match(/const DISMISS_COLS = '([^']+)'/)[1].split(',')) ok(new RegExp('\\n\\s+' + col + '\\s').test(SQL_DISMISS), 'column ' + col);
  ok(/p_place::text/.test(SQL_DISMISS), 'the place as Postgres writes the jsonb (C.placeText makes the same text)');
  for (const [k, w] of Object.entries(C.DISMISS_WORDS)) ok(SQL_DISMISS.includes("raise exception '" + w.replace(/'/g, "''") + "'"), k + ': ' + w);
});
check('the demo twins of ts_flag_dismiss and ts_flag_undismiss: who, the refusals in their words, the job and place from the day (never the caller), idempotent, undo', () => {
  const raw = edRow([PS('Distro Packager', PL('Slane', 'named')), Object.assign(onJob(ES('s2', '16:00', '18:00'), SJ('c-pack', 'Distro Packager')), {})]);
  const W = C.DISMISS_WORDS, me = { email: 'Lead@WizardTrees.com', now: '2026-10-07T17:15:00Z', id: 'z1' };
  const go = (input, ctx, list) => C.flagDismiss(list || [], raw, Object.assign({ shift_id: 's1', code: 'job_place' }, input || {}), Object.assign({}, me, ctx || {}));
  eq(go({}, { email: '' }).error, W.who, 'no sign-in');
  eq(go({ code: 'midnight_split' }).error, W.code, 'another flag');
  eq(go({ code: '' }).error, W.code);
  eq(C.flagDismiss([], null, { shift_id: 's1', code: 'job_place' }, me).error, W.day, 'no such day');
  eq(go({}, { canView: () => false }).error, W.day, 'a day the sign-in cannot see');
  eq(go({ shift_id: 'nope' }).error, W.shift, 'a shift not on the day');
  eq(go({ shift_id: '' }).error, W.shift);
  eq(go({ shift_id: 's2' }).error, W.place, 'a shift with no place');
  eq(go({ reason: 'x'.repeat(201) }).error, W.reason, 'a reason over 200');
  eq([W.who, W.code, W.day, W.shift, W.place, W.reason, W.check], ['Only timesheet sign-ins can mark a warning as checked', 'Only a Job vs place warning can be marked as checked',
    'No such day, or you cannot see it', 'That shift is not on this day any more (it may have changed in Gusto). Reload and try again',
    'That shift has no clock-in place, so it has no Job vs place warning', 'The reason can be at most 200 characters', 'No such check, or you cannot see it'], 'the words');
  // stored: the job and place from the day itself, whatever the caller sends; the sign-in in lower case; the reason one line
  const a = go({ job: 'Deleaf/Harvest - Slane', place: '{"site": "Imperial"}', reason: '  right \n  job\there ' });
  ok(a.ok, a.error);
  eq(a.row, { id: 'z1', day_id: raw.id, company: 'filifera', employee_uuid: 'e1', work_date: '2026-10-06', shift_id: 's1', code: 'job_place', job: 'Distro Packager',
    place: '{"at": "in", "how": "named", "site": "Slane"}', reason: 'right job here', dismissed_by: 'lead@wizardtrees.com', dismissed_at: '2026-10-07T17:15:00.000Z', undone_by: null, undone_at: null }, 'the stored row');
  eq(go({ reason: 'x'.repeat(200) }).ok, true, '200 is fine');
  eq(go({ reason: '   ' }).row.reason, null, 'a blank reason is none');
  // the window and pay periods are never asked: a check of a day long gone still saves
  ok(C.flagDismiss([], Object.assign({}, raw, { work_date: '2025-01-03' }), { shift_id: 's1', code: 'job_place' }, me).ok, 'an old day');
  // idempotent: the same check again returns the one there, unchanged
  const b = go({ reason: 'again' }, { id: 'z2', email: 'other@wizardtrees.com', now: '2026-10-07T18:00:00Z' }, a.list);
  eq([b.ok, b.row, b.list.length], [true, a.row, 1], 'the same row, nothing added');
  eq(C.placeDismissed(raw, 's1', b.list), a.row, 'it holds on the board');
  eq(go({ code: ' JOB_PLACE ' }, {}, b.list).row, a.row, 'the code in any case');
  // Gusto changed the shift's job since: the old check is closed (superseded) and a new one made on the job it has now
  const moved = edRow([PS('Deleaf/Harvest', PL('Slane', 'named'))]);
  const sup = C.flagDismiss(b.list, moved, { shift_id: 's1', code: 'job_place' }, Object.assign({}, me, { id: 'z9', now: '2026-10-07T18:30:00Z' }));
  eq([sup.row.id, sup.row.job, sup.list.length, sup.list.find(x => x.id === 'z1').undone_by, sup.list.find(x => x.id === 'z1').undone_at],
    ['z9', 'Deleaf/Harvest', 2, 'superseded', '2026-10-07T18:30:00.000Z'], 'superseded, then the new one');
  eq([C.placeDismissed(moved, 's1', sup.list).id, C.placeDismissed(raw, 's1', sup.list)], ['z9', null], 'only the new one holds');
  // undo
  const U = (id, ctx, list) => C.flagUndismiss(list || b.list, id, Object.assign({ email: 'Other@WizardTrees.com', now: '2026-10-07T19:00:00Z' }, ctx || {}));
  eq(U('z1', { email: '' }).error, W.who, 'no sign-in');
  eq(U('nope').error, W.check, 'no such check');
  eq(U('z1', { canView: () => false }).error, W.check, 'one the sign-in cannot see');
  const u = U('z1');
  eq([u.ok, u.row.undone_by, u.row.undone_at, u.row.dismissed_by, u.list.length], [true, 'other@wizardtrees.com', '2026-10-07T19:00:00.000Z', 'lead@wizardtrees.com', 1], 'undone, by whom and when');
  eq(C.placeDismissed(raw, 's1', u.list), null, 'the flag shows again');
  const u2 = U('z1', { email: 'third@wizardtrees.com', now: '2026-10-07T20:00:00Z' }, u.list);
  eq([u2.ok, u2.row], [true, u.row], 'already undone: as it is');
  // after an undo a new check is a new row
  const c = go({}, { id: 'z3' }, u.list);
  eq([c.row.id, c.list.length, C.placeDismissed(raw, 's1', c.list).id], ['z3', 2, 'z3'], 'checked again');
});
await acheck('demo: Job is right and Undo round trip through the page (Saving..., the toast, the check for the sign-in being previewed), and pressing it twice keeps one check', async () => {
  const app = block('ts-app'), line = re => { const m = app.match(re); if (!m) throw new Error('not in the page: ' + re); return m[0]; };
  const raw = edRow([PS('Deleaf/Harvest', PL('Slane', 'named'))]);
  const toasts = [], renders = [], draws = [];
  const S = { me: { email: 'boss@wizardtrees.com', is_admin: true }, viewer: { email: 'lead@wizardtrees.com' }, rows: new Map([[raw.id, raw]]), dismissals: new Map(), dismissState: 'ok', dismissGen: 0, dismissTouched: new Map() };
  let PD = null;
  // pdDraw (the drawing that keeps the table's scroll and moves the focus) is tested on its own below
  const env = { C, S, DEMO: true, actor: () => S.viewer || S.me, filterViewer: () => null, errText: e => String((e && e.message) || e), toast: m => toasts.push(m),
    pdSel: (...a) => a.join('|'), pdDraw: (from, to, focus) => { renders.push(PD && [...PD.busy]); draws.push([from, to, !!focus]); },
    refreshDay: async () => { throw new Error('the demo never reads again'); }, sb: null, isSetupError: () => false };
  const code = ['let demoSeq = 100;', line(/\n  const PD = \{[^\n]*\n/), line(/\n  const demoSees = [^\n]*\n/), 'let dismissIdx = null;',
    ...['dismissChanged', 'dismissalsFor', 'dismissOn', 'runDismiss', 'placeOkOne', 'placeUndoOne'].map(appFn), 'return { PD, placeOkOne, placeUndoOne, dismissalsFor };'].join('\n');
  const P = new Function(...Object.keys(env), code)(...Object.values(env));
  PD = P.PD;
  await P.placeOkOne(raw.id, 's1');
  eq(renders[0], [raw.id + '|s1'], 'Saving... while it goes (the key is busy at the first redraw)');
  eq([...P.PD.busy], [], 'then free');
  const OKS = 'place-ok|' + raw.id + '|s1';
  eq(draws, [[OKS, [OKS], false], [OKS, ['place-undo|demo-check-101', OKS], true]], 'the table kept where the button was; the focus on its Undo');
  const d = [...S.dismissals.values()];
  eq([d.length, d[0].dismissed_by, d[0].job, d[0].place, d[0].id], [1, 'lead@wizardtrees.com', 'Deleaf/Harvest', '{"at": "in", "how": "named", "site": "Slane"}', 'demo-check-101'], 'in memory, as the previewed sign-in');
  eq(toasts.pop(), 'Marked as checked, for everyone. Nothing changed in Gusto.');
  eq(C.placeDismissed(raw, 's1', P.dismissalsFor(raw.id)).id, 'demo-check-101', 'the board sees it');
  await P.placeOkOne(raw.id, 's1');
  eq([S.dismissals.size, toasts.pop()], [1, 'Marked as checked, for everyone. Nothing changed in Gusto.'], 'twice: still one');
  draws.length = 0;
  await P.placeUndoOne('demo-check-101');
  eq([S.dismissals.get('demo-check-101').undone_by, C.placeDismissed(raw, 's1', P.dismissalsFor(raw.id)), toasts.pop()], ['lead@wizardtrees.com', null, 'Undone: the Job vs place warning shows again.'], 'undone: the flag is back');
  eq(draws, [['place-undo|demo-check-101', ['place-undo|demo-check-101'], false], ['place-undo|demo-check-101', [OKS, 'place-undo|demo-check-101'], true]], 'Undo: the focus back on Job is right');
  await P.placeOkOne(raw.id, 's1');
  eq([S.dismissals.size, C.placeDismissed(raw, 's1', P.dismissalsFor(raw.id)).id], [2, 'demo-check-103'], 'checked again: a new check');
  // a refusal: the server's words in a toast
  await P.placeOkOne(raw.id, 'nope');
  eq(toasts.pop(), "Couldn't mark it as checked: " + C.DISMISS_WORDS.shift, 'a refusal in the server\'s words');
  S.viewer = { email: '' };
  await P.placeOkOne(raw.id, 's1');
  eq(toasts.pop(), "Couldn't mark it as checked: " + C.DISMISS_WORDS.who);
  await P.placeUndoOne('demo-check-103');
  eq([toasts.pop(), S.dismissals.get('demo-check-103').undone_at], ["Couldn't undo it: " + C.DISMISS_WORDS.who, null], 'an Undo refused says why, and nothing changed');
});
// (review 2026-11-20) live, with a stand-in server: the server stores the job ts_days has now, which can differ from the one
// the board showed at the press. The check must hold on the day as clicked; a check this press made on a job nobody here saw
// is taken back, the day is read again, and the toast never says it was checked.
await acheck('live: Job is right on a shift Gusto changed since the board showed it stores nothing the person did not see', async () => {
  const app = block('ts-app'), line = re => { const m = app.match(re); if (!m) throw new Error('not in the page: ' + re); return m[0]; };
  const shown = edRow([PS('Deleaf/Harvest', PL('Slane', 'named'))]), now = edRow([PS('Distro Packager', PL('Slane', 'named'))]);
  const build = o => {
    const toasts = [], calls = [], reads = [];
    const S = { me: { email: 'boss@wizardtrees.com', is_admin: false }, viewer: null, rows: new Map([[shown.id, shown]]), dismissals: new Map(o.had || []), dismissState: 'ok', dismissGen: 0, dismissTouched: new Map() };
    const sb = { rpc: async (fn, args) => { calls.push([fn, args]); return o.rpc(fn, args); } };
    const env = { C, S, DEMO: false, actor: () => S.me, filterViewer: () => null, errText: e => String((e && e.message) || e), toast: m => toasts.push(m),
      pdSel: (...a) => a.join('|'), pdDraw: () => {}, refreshDay: async k => { reads.push(k); S.rows.set(k, now); return { ok: true }; }, sb, isSetupError: () => false };
    const code = ['let demoSeq = 100;', line(/\n  const PD = \{[^\n]*\n/), line(/\n  const demoSees = [^\n]*\n/), 'let dismissIdx = null;',
      ...['dismissChanged', 'dismissalsFor', 'dismissOn', 'runDismiss', 'placeOkOne', 'placeUndoOne'].map(appFn), 'return { placeOkOne, dismissalsFor };'].join('\n');
    return Object.assign(new Function(...Object.keys(env), code)(...Object.values(env)), { S, toasts, calls, reads });
  };
  const stored = o => DZ(Object.assign({ id: 'live-1', day_id: shown.id, job: 'Distro Packager', dismissed_by: 'boss@wizardtrees.com' }, o || {}));
  const undone = d => Object.assign({}, d, { undone_by: 'boss@wizardtrees.com', undone_at: '2026-10-07T18:01:00Z' });
  const NOT = "This shift's job or place changed in Gusto since the board showed it, so it was not marked as checked. Look at it again.";
  // the review's case: the board shows Deleaf/Harvest at Slane; Gusto moved it to Distro Packager; the server stores that
  const a = build({ rpc: fn => fn === 'ts_flag_dismiss' ? { data: stored(), error: null } : { data: undone(stored()), error: null } });
  await a.placeOkOne(shown.id, 's1');
  eq(a.calls, [['ts_flag_dismiss', { p_day_id: shown.id, p_shift_id: 's1', p_code: 'job_place', p_reason: null }], ['ts_flag_undismiss', { p_id: 'live-1' }]], 'made by this press on a job nobody saw: taken back');
  eq([a.reads, a.toasts, a.S.dismissals.get('live-1').undone_at], [[shown.id], [NOT], '2026-10-07T18:01:00Z'], 'the day read again; never "Marked as checked"');
  eq(C.placeDismissed(a.S.rows.get(shown.id), 's1', a.dismissalsFor(shown.id)), null, 'the Distro Packager warning still shows for everyone');
  // someone else had checked Gusto's job already (their row comes back): it stays theirs, nothing taken back
  const b = build({ rpc: () => ({ data: stored({ id: 'theirs', dismissed_by: 'lead@wizardtrees.com' }), error: null }) });
  await b.placeOkOne(shown.id, 's1');
  eq([b.calls.map(c => c[0]), b.reads, b.toasts], [['ts_flag_dismiss'], [shown.id], [NOT]], 'another sign-in\'s check: left alone');
  // one already here before the press is never taken back either
  const c = build({ had: [['live-1', stored()]], rpc: () => ({ data: stored(), error: null }) });
  await c.placeOkOne(shown.id, 's1');
  eq(c.calls.map(x => x[0]), ['ts_flag_dismiss'], 'a check already read: left alone');
  // taking it back failed: says so, and how to put it right
  const d = build({ rpc: fn => fn === 'ts_flag_dismiss' ? { data: stored(), error: null } : { data: null, error: { message: 'timeout' } } });
  await d.placeOkOne(shown.id, 's1');
  eq(d.toasts, ["This shift's job or place changed in Gusto since the board showed it, and the check saved on Gusto's job couldn't be taken back (timeout). Look at it again, and press Undo if that job is not right."]);
  // the job as shown: checked, no second call, no read
  const e = build({ rpc: () => ({ data: stored({ job: 'Deleaf/Harvest' }), error: null }) });
  await e.placeOkOne(shown.id, 's1');
  eq([e.calls.length, e.reads, e.toasts, C.placeDismissed(shown, 's1', e.dismissalsFor(shown.id)).id], [1, [], ['Marked as checked, for everyone. Nothing changed in Gusto.'], 'live-1'], 'as shown: checked');
  // a refusal: the server's words
  const f = build({ rpc: () => ({ data: null, error: { message: C.DISMISS_WORDS.shift } }) });
  await f.placeOkOne(shown.id, 's1');
  eq([f.calls.length, f.reads, f.toasts], [1, [], ["Couldn't mark it as checked: " + C.DISMISS_WORDS.shift]]);
});
// (review 2026-11-20) render() draws the tables again at their left edge: pdDraw keeps the sideways scroll of the table the
// button was pressed in and puts the focus on the first button of to that is there, without scrolling the page
check('Job is right and Undo keep the table where it was scrolled sideways, and leave the focus on the button that took the pressed one\'s place', () => {
  const app = block('ts-app');
  const wrapA = { scrollLeft: 290 }, wrapB = { scrollLeft: 0 }, log = [];
  let dom = { '#ok': { closest: () => wrapA } };
  const document = { querySelector: sel => dom[sel] || null };
  const render = () => { log.push('render'); wrapB.scrollLeft = 0; dom = { '#undo': { closest: () => wrapB, disabled: false, focus: o => log.push(['focus', o]) }, '#ok': null }; };
  const pdDraw = new Function('document', 'render', appFn('pdDraw') + '\nreturn pdDraw;')(document, render);
  pdDraw('#ok', ['#gone', '#undo'], true);
  eq([wrapB.scrollLeft, log], [290, ['render', ['focus', { preventScroll: true }]]], 'the new table at the old scroll, the focus on Undo, the page not scrolled');
  log.length = 0;
  pdDraw('#undo', ['#undo'], false);
  eq([wrapB.scrollLeft, log], [290, ['render']], 'no focus while it is saving');
  // a phone card (no table): nothing scrolled, still focused
  const card = { closest: () => null, disabled: false, focus: () => log.push('focus') };
  log.length = 0;
  new Function('document', 'render', appFn('pdDraw') + '\nreturn pdDraw;')({ querySelector: () => card }, () => log.push('render'))('#x', ['#x'], true);
  eq(log, ['render', 'focus'], 'a phone card: focused');
  ok(/const pdSel = \(act, a, b\) => /.test(app) && /CSS\.escape/.test(app.match(/const pdSel = [\s\S]*?;\n/)[0]), 'the buttons found by their data, escaped');
});

// ---------------------------------------------------------------------------------------------
// 21. a deleaf crew's Packaging and Deleaf/Harvest buttons (Gianni 2026-11-04: buttons on the crew's tab, "then under deleaf
//     options to organize by location")
// ---------------------------------------------------------------------------------------------
{
  const sh = (id, title, min, o) => Object.assign({ id, in: '2026-10-27T07:00:00-07:00', out: '2026-10-27T08:00:00-07:00', span_min: min, worked_min: min, breaks: [] }, title ? { job: { id: 'j' + id, title } } : {}, o);
  const day = (shifts, o) => Object.assign({ id: 'd1', company: 'filifera', employee_uuid: 'u1', employee_name: 'Made Up', region: 'CA', work_date: '2026-10-27', job_title: 'Distro Packager',
    worked_min: shifts.reduce((a, s) => a + s.worked_min, 0), span_min: shifts.reduce((a, s) => a + s.span_min, 0), reg_min: 480, ot_min: 49, dt_min: 0, ot_src: 'gusto', paid_break_min: 25, unpaid_break_min: 30,
    flags: [{ code: 'no_meal' }], shifts }, o);
  const mixed = () => day([
    sh('1', 'Distro Packager', 285, { breaks: [{ paid: true, min: 25 }, { paid: false, min: 30 }] }),
    sh('2', 'Deleaf/Harvest - Imperial', 70),
    sh('3', 'Distro Packager', 174, { out: null }) ]);
  check('the buttons: a day with packing and deleaf shows under each with only those shifts and their hours', () => {
    const [p] = C.workRows([mixed()], 'pack', ''), [d] = C.workRows([mixed()], 'deleaf', '');
    eq(p.shifts.map(s => s.id), ['1', '3']); eq(p.worked_min, 459); eq(p.paid_break_min, 25); eq(p.unpaid_break_min, 30); eq(p.open, true); eq(p.last_out, null);
    eq(d.shifts.map(s => s.id), ['2']); eq(d.worked_min, 70); eq(d.unpaid_break_min, 0); eq(d.job_title, 'Deleaf/Harvest - Imperial'); eq(d.work_site, 'Imperial');
  });
  check('the buttons: a part of a day keeps the day\'s flags, and leaves overtime blank', () => {
    const [p] = C.workRows([mixed()], 'pack', '');
    eq(p.part, true); eq(p.ot_min, null); eq(p.dt_min, null); eq(p.reg_min, null); eq(p.flags, [{ code: 'no_meal' }]);
    eq(C.buildCsv([p]).split('\r\n')[1].split(',').slice(10, 13), ['', '', ''], 'Regular, OT and DT in the CSV');
  });
  check('the buttons: time on another job is never a gap off the clock', () => {
    const at = (a, b) => ({ in: '2026-10-27T' + a + ':00-07:00', out: '2026-10-27T' + b + ':00-07:00' });
    const r = day([sh('1', 'Distro Packager', 315, at('06:58', '12:13')), sh('2', 'Deleaf/Harvest - Imperial', 70, at('13:00', '14:10')), sh('3', 'Distro Packager', 174, at('14:28', '17:22'))]);
    eq(C.dayGaps(r, 'America/Los_Angeles').map(g => g.min), [47, 18], 'the whole day has both');
    eq(C.dayGaps(C.workRows([r], 'pack', '')[0], 'America/Los_Angeles'), [], 'Packaging has none: the Imperial shift is between its two');
    const two = day([sh('1', 'Distro Packager', 60, at('07:00', '08:00')), sh('2', 'Distro Packager', 60, at('08:40', '09:40')), sh('3', 'Deleaf/Harvest - Slane', 60, at('10:00', '11:00'))]);
    eq(C.dayGaps(C.workRows([two], 'pack', '')[0], 'America/Los_Angeles').map(g => [g.min, g.afterShift]), [[40, 0]], 'two in a row keep theirs');
    ok(/const gaps = C\.dayGaps\(r, tz\);/.test(appFn('breaksCell')), 'the chips');
    ok(/const gaps = dayGaps\(r, rowTz\(r\)\);/.test(src), 'the phone line');
  });
  check('the buttons: a part counts the breaks of finished shifts, and no last clock-out while a shift is open', () => {
    const r = day([sh('1', 'Distro Packager', 60), sh('2', 'Deleaf/Harvest - Slane', 60), sh('3', 'Deleaf/Harvest - Slane', 0, { out: null, breaks: [{ paid: false, min: 30 }] })]);
    const [d] = C.workRows([r], 'deleaf', '');
    eq(d.unpaid_break_min, 0); eq(d.last_out, null); eq(d.open, true);
  });
  check('the location headings print a site and nothing else', () => {
    const m = block('ts-app').match(/const siteRows =[\s\S]*?const sitePeople =[^\n]*\n/);
    ok(m, 'the helpers'); ok(!/coName|department|\.company/.test(m[0]), 'no company or department');
    ok(m[0].match(/g\.site/g).length === 4, 'each takes its heading from the site');
  });
  check('the buttons: a whole day keeps its overtime', () => {
    const [p] = C.workRows([day([sh('1', 'Distro Packager', 529)])], 'pack', '');
    eq(p.ot_min, 49); eq(p.part, undefined); eq(p.worked_min, 529);
  });
  check('the buttons: Packaging and Deleaf/Harvest always add up to All', () => {
    const rows = [mixed(), day([sh('4', 'Distro/Trim Lead', 300)], { id: 'd2' }), day([sh('5', 'Deleaf/Harvest', 100), sh('6', 'Deleaf/Harvest - Slane', 50)], { id: 'd3' }), day([sh('7', '', 60)], { id: 'd4', job_title: '' })];
    const sum = rs => rs.reduce((a, r) => a + r.worked_min, 0);
    eq(sum(C.workRows(rows, 'pack', '')) + sum(C.workRows(rows, 'deleaf', '')), sum(rows));
  });
  check('the buttons: a site is the job\'s; a plain job takes the deleaf site it was clocked in at, else No location', () => {
    const rows = [day([sh('1', 'Deleaf/Harvest - Olympic', 60), sh('2', 'Deleaf/Harvest', 60, { place: { site: 'Slane', how: 'named' } }), sh('3', 'Deleaf/Harvest', 60, { place: { site: 'Union Pacific', how: 'near' } }), sh('4', 'Deleaf/Harvest', 60)])];
    eq(C.workRows(rows, 'deleaf', '').map(r => [r.work_site, r.worked_min]), [['Olympic', 60], ['Slane', 60], [C.NO_SITE, 120]]);
    eq(C.workSites(rows), ['Slane', 'Olympic', C.NO_SITE]);
  });
  check('the buttons: one location shows that site\'s shifts only, and a day at two sites shows under each', () => {
    const r = day([sh('1', 'Deleaf/Harvest - Imperial', 305), sh('2', 'Deleaf/Harvest - Olympic', 387)]);
    eq(C.workRows([r], 'deleaf', 'Olympic').map(x => x.shifts.map(s => s.id)), [['2']]);
    eq(C.bySite(C.workRows([r], 'deleaf', '')).map(g => [g.site, g.totals.worked_min, g.totals.people]), [['Imperial', 305, 1], ['Olympic', 387, 1]]);
  });
  check('the buttons: a shift whose job is not known yet, and a day with no shifts, go by the day\'s job', () => {
    eq(C.workRows([day([sh('1', '', 60)], { job_title: 'Deleaf/Harvest - Slane' })], 'deleaf', '').map(r => r.work_site), ['Slane']);
    eq(C.workRows([day([], { job_title: 'Deleaf/Harvest - Slane', worked_min: 240 })], 'deleaf', 'Slane').map(r => r.worked_min), [240]);
    eq(C.workRows([day([], { job_title: 'Distro Packager', worked_min: 240 })], 'deleaf', ''), []);
  });
  check('the buttons: never change the rows they read', () => {
    const r = mixed(), was = J(r);
    C.workRows([r], 'pack', ''); C.workRows([r], 'deleaf', ''); C.workSites([r]);
    eq(J(r), was);
  });
  check('the buttons: only on a tab whose crew mostly holds Deleaf/Harvest jobs', () => {
    const job = title => ({ id: 'j' + title, title }), who = (u, jobs, o) => Object.assign({ company: 'filifera', employee_uuid: u, department: 'Crew', active: true, jobs }, o);
    const view = { members: ['a', 'b', 'c', 'd', 'e'].map(u => ({ company: 'filifera', employee_uuid: u })) };
    const dl = [job('Distro Packager'), job('Deleaf/Harvest - Slane')], pk = [job('Distro Packager')];
    eq(C.workView(view, [who('a', dl), who('b', dl), who('c', dl), who('d', dl)]), true, 'all of them');
    eq(C.workView(view, [who('a', dl), who('b', dl), who('c', dl), who('d', pk)]), true, 'three in four');
    eq(C.workView(view, [who('a', dl), who('b', dl), who('c', dl), who('d', pk), who('e', pk)]), false, 'three in five');
    eq(C.workView(view, [who('a', dl), who('b', dl), who('c', dl), who('d', pk), who('e', pk, { active: false })]), true, 'someone who left does not count');
    eq(C.workView(view, [who('a', null)]), false, 'jobs not loaded');
    eq(C.workView(view, []), false, 'nobody');
    eq(C.workView({ members: [] }, [who('a', dl)]), false, 'nobody in the view');
  });
  check('the buttons: part of a day offers only its own shifts\' moves', () => {
    ok(/\.filter\(x => !r\.part \|\| r\.shifts\.some\(/.test(appFn('placeMoves')), 'placeMoves');
  });
  check('the buttons: a demo tab shows them, and a hidden control never filters', () => {
    const vs = C.normViews(demo.views);
    eq(vs.filter(v => C.workView(v, demo.people)).map(v => v.label), ['Deleaf Crew']);
    ok(/const workNow = \(\) => workOn\(\) \? S\.work : 'all';/.test(src), 'workNow');
    ok(/id="workRow" hidden/.test(src), 'the row starts hidden');
    ok(/case 'clear-filters':[\s\S]{0,160}S\.work = 'all'/.test(src), 'Clear filters clears them');
    ok(!/store\.(get|set)\('work'/.test(src), 'they start clear, like every other filter');
  });
}

// ---------------------------------------------------------------------------------------------
// 25. the clock-in tap (Gianni 2026-11-09, "yes build": someone forgets to clock out on day N; the next morning their
//     clock-in tap at T closes the open shift instead, so Gusto carries day N's shift to T on day N+1, and they clock in
//     again a few minutes later. Yesterday ends at its real time, today starts at T.) Made-up people only.
// ---------------------------------------------------------------------------------------------
{
  const TODAY = '2026-10-06', NOW_T = '2026-10-06T15:30:00Z';   // Tue 8:30 AM PDT
  const who = { email: 'boss@wizardtrees.com', is_admin: true };
  const T5 = MSH('t9', '2026-10-05', '11:00:00', '23:59:59', [['13:00', '13:10', 'rest'], ['14:30', '15:00', 'meal']]);
  const ROW5 = Object.assign(MROW('2026-10-05', [T5], [MFLAG('start')]), { note: 'In 11 To 5:35' });   // the person's own note
  const C6 = MSH('t9', '2026-10-06', '00:00:00', '07:46:12');                  // Gusto's carried part, ended by the tap
  const N6 = MSH('t10', '2026-10-06', '08:02:38', null);                       // the clock-in 16 minutes later, still running
  const N6F = MSH('t10', '2026-10-06', '08:02:38', '16:30:00', [['10:00', '10:10', 'rest'], ['12:00', '12:30', 'meal']]);
  const day6 = (shifts, flags) => MROW('2026-10-06', shifts, flags || [MFLAG('cont')]);
  const ROW6 = day6([C6, N6]), ROW6F = day6([C6, N6F]), ROW6N = day6([C6]);
  // the person's Gusto shifts the day before and after a row, as the page gives them (rawNeighbors)
  const nbOf = (raw, rows) => (rows || [ROW5, ROW6]).filter(r => r.work_date === C.addDays(raw.work_date, -1) || r.work_date === C.addDays(raw.work_date, 1))
    .flatMap(r => r.shifts.filter(s => !s.hours_only && s.in).map(s => ({ id: String(s.id), in: s.in, out: s.out || null, date: r.work_date, breaks: s.breaks || [] })));
  const TAP = (raw, today, nb) => C.clockInTap(raw, nb || nbOf(raw), { today: today || TODAY });
  const T_ISO = '2026-10-06T07:46:12-07:00';

  check('clock-in tap: a morning tap that closed the day before\'s open shift, with the next clock-in within 2 hours (or none yet, today), is spotted on the day after', () => {
    const t = TAP(ROW6);
    ok(t, 'spotted');
    eq([String(t.shift.id), t.at, t.date, String(t.prev.id), t.prev.date, String(t.next.id), t.running, t.samePeriod], ['t9', T_ISO, '2026-10-05', 't9', '2026-10-05', 't10', true, true]);
    eq(C.tapIso(t, C.TZ), T_ISO, 'the tap to the second, with its offset');
    // the flag, its words today and on a later day, the button and the form's field
    const f = C.clockInTapFlag(t, ROW6, TODAY);
    eq(f, { code: 'clockin_tap', sev: 'warn', msg: "The 7:46 AM tap likely was today's clock-in: it ended yesterday's open shift." });
    eq([C.flagLabel(f), C.flagSev(f), C.FLAGS.clockin_tap.label], ['Clock-in tap', 'warn', 'Clock-in tap']);
    eq(C.clockInTapText(t, ROW6, '2026-10-08'), "The 7:46 AM tap likely was this day's clock-in: it ended the open shift from Mon, Oct 5.");
    eq([C.clockInTapLabel(t, ROW6, TODAY), C.clockInTapLabel(t, ROW6, '2026-10-08')], ['7:46 AM was the clock-in for today', '7:46 AM was the clock-in for Tue, Oct 6']);
    eq([C.tapEndLabel(t, ROW6, TODAY), C.tapEndLabel(t, ROW6, '2026-10-08')], ["Yesterday's real end", 'Real end on Mon, Oct 5']);
    // the next clock-in finished already, or exactly 2 hours after the tap: still the tap
    ok(TAP(ROW6F) && !TAP(ROW6F).running, 'the next shift finished');
    const at120 = day6([C6, MSH('t10', '2026-10-06', '09:46:12', null)]);
    ok(TAP(at120), 'the next clock-in exactly 2 hours after the tap');
    // no clock-in yet: only on the row's today (a past day with nothing after the tap is no clock-in tap)
    const none = TAP(ROW6N);
    eq([!!none, none && none.next, none && none.running], [true, null, false], 'no next shift yet, today');
    eq(TAP(ROW6N, '2026-10-07'), null, 'no next shift on a past day');
  });
  check('clock-in tap: not spotted on Gusto\'s 11:59:59 PM cutoff, a next clock-in over 2 hours later, a day not flagged as a forgotten clock-out, an afternoon or night tap, or without the day before', () => {
    eq(TAP(day6([MSH('t9', '2026-10-06', '00:00:00', '23:59:59')])), null, 'carried to 11:59:59 PM: Gusto\'s cutoff, not a tap');
    eq(TAP(day6([MSH('t9', '2026-10-06', '00:00:00', '00:00:00')])), null, 'midnight itself is no tap');
    eq(TAP(day6([C6, MSH('t10', '2026-10-06', '09:46:13', null)])), null, 'the next clock-in 2 hours and a second after the tap');
    eq(TAP(day6([C6, MSH('t10', '2026-10-06', '11:30:00', '16:00:00')])), null, 'the next shift hours later');
    eq(TAP(day6([C6, N6], [])), null, 'not flagged as a forgotten clock-out (no midnight_split)');
    eq(TAP(day6([MSH('t9', '2026-10-06', '00:00:00', '13:30:05'), MSH('t10', '2026-10-06', '13:40:00', null)])), null, 'an afternoon tap');
    eq(TAP(day6([MSH('t9', '2026-10-06', '00:00:00', '02:00:00'), MSH('t10', '2026-10-06', '02:10:00', '06:00:00')])), null, 'a night clock-out at 2 AM');
    eq(TAP(ROW6, TODAY, []), null, 'the day before not known: no split, no tap');
    eq(TAP(ROW6, TODAY, nbOf(ROW6).map(n => Object.assign({}, n, { id: 'other' }))), null, 'another shift id the day before: no split');
  });
  check('clock-in tap: the real end from the person\'s own note ("In 11 To 5:35" is 5:35 PM, "out 4:50pm", "-6", none)', () => {
    eq(C.noteEndTime('In 11 To 5:35', 660), 17 * 60 + 35, 'a bare hour from 1 to 11 is PM');
    eq(C.noteEndTime('out 4:50pm', 420), 16 * 60 + 50);
    eq(C.noteEndTime('-6', 660), 18 * 60);
    eq(C.noteEndTime('Night irrigation check', 660), null, 'no time in it');
    eq([C.noteEndTime('', 660), C.noteEndTime(null, 660)], [null, null]);
    eq(C.noteEndTime('11-5:35 pm', 660), 17 * 60 + 35);
    eq(C.noteEndTime('clocked out at 17:35', 660), 17 * 60 + 35);
    eq(C.noteEndTime('In 7 to 3:35, forgot to clock out', 420), 15 * 60 + 35);
    eq(C.noteEndTime('to 12:30', 420), 12 * 60 + 30, 'noon is noon');
    eq(C.noteEndTime('to 5:35 am', 660), null, 'an end before the start says nothing');
    eq(C.noteEndTime('to 11:59 pm', 660), null, '11:59 PM is Gusto\'s cutoff, not an end');
    eq(C.noteEndTime('Nov 8 to 11/9', 660), null, 'a date is not a time');
    const t = TAP(ROW6);
    eq(C.tapNoteEnd(ROW5, ROW6, t), { min: 17 * 60 + 35, text: 'In 11 To 5:35' }, 'from the day before\'s note');
    eq(C.tapNoteEnd(Object.assign({}, ROW5, { note: null }), ROW6, t), null, 'none');
    // on the split shift's own notes (either day), never a line written through this page
    const own = Object.assign({}, ROW6, { shifts: [Object.assign({}, C6, { notes: [{ text: 'out 4:50pm', author: 'Test Midnight', at: null, app: false, by: null, kind: 'other', src: 'csv' }] }), N6] });
    eq(C.tapNoteEnd(Object.assign({}, ROW5, { note: null }), own, t), { min: 16 * 60 + 50, text: 'out 4:50pm' });
    const app = Object.assign({}, ROW6, { shifts: [Object.assign({}, C6, { notes: [{ text: 'left at 4', author: 'Claude Claude', at: null, app: true, by: 'boss@wizardtrees.com', kind: 'note', src: 'csv' }] }), N6] });
    eq(C.tapNoteEnd(Object.assign({}, ROW5, { note: null }), app, t), null);
    // (review 2026-11-09) Pacific punches on a New York row (rowClock 'punch'): the note is on the person's clock and the
    // field on the row's zone, so the note fills in nothing (the manager types the end)
    const nyRow = r => Object.assign({}, r, { id: r.id.replace('filifera', 'wtny'), company: 'wtny', region: 'NY' });
    const n5 = nyRow(ROW5), n6 = nyRow(ROW6), tn = C.clockInTap(n6, nbOf(n6, [n5, n6]), { today: TODAY });
    ok(tn && C.rowClock(n6) === 'punch', 'spotted on the punch clock');
    eq(C.tapNoteEnd(n5, n6, tn), null, 'no prefill across clocks');
  });

  // the plan, then each op through the server's stand-in (C.submitEdit, the demo's), as the page sends them
  const ctxOf = (day, prev, endT, o) => Object.assign({ day: { raw: day, board: day, edits: [], neighbors: nbOf(day, [prev, day]) },
    prev: { raw: prev, board: prev, edits: [], neighbors: nbOf(prev, [prev, day]), around: [] }, who, now: NOW_T, endT, fix: true }, o || {});
  const sendAll = (plan, day, prev, reason) => {
    let list = [];
    const notes = C.tapNotes(plan.tap, plan.end, C.TZ);
    return plan.ops.map(x => {
      const r = C.submitEdit(list, x.day === 'prev' ? prev : day, { shift_id: x.op.shift_id, action: x.op.action, after: x.op.after, note: reason || (x.day === 'prev' ? notes.end : notes.start), expect: x.op.expect },
        { email: who.email, now: NOW_T, id: 'tap-' + (list.length + 1) });
      if (!r.ok) throw new Error(r.error);
      list = r.edits;
      return r.edit;
    });
  };
  const shape = e => ({ action: e.action, shift_id: e.shift_id, work_date: e.work_date, before: e.before, after: e.after, times_status: e.times_status, breaks_status: e.breaks_status, note: e.note });
  const END_EDIT = { action: 'update', shift_id: 't9', work_date: '2026-10-05', before: C.shiftSnap(T5), after: { in: T5.in, out: '2026-10-05T17:35:00-07:00', breaks: C.snapBreaks(T5.breaks) },
    times_status: 'pending', breaks_status: 'none', note: 'Ended at 5:35 PM: the 7:46 AM tap the next morning was the clock-in' };
  const START_NOTE = "Started at 7:46 AM: that tap ended yesterday's open shift";
  check('clock-in tap: Save sends the first day\'s end, then a start-only change of the running shift (after.out null), with these exact shapes', () => {
    const plan = C.clockInTapPlan(ctxOf(ROW6, ROW5, '17:35'));
    ok(!plan.error, plan.error);
    eq([plan.wait, plan.already, plan.end, plan.ops.map(x => [x.day, x.op.type, x.op.action, x.op.shift_id])],
      ['running', false, '2026-10-05T17:35:00-07:00', [['prev', 'submit', 'update', 't9'], ['day', 'submit', 'update', 't10']]], 'the end first, then the start');
    eq(plan.ops[1].op.after, { in: T_ISO, out: null, breaks: [] }, 'the start only, no end');
    const [a, b] = sendAll(plan, ROW6, ROW5);
    eq(shape(a), END_EDIT, 'the first day\'s end: the editor\'s first-day fix (the worker\'s midnight-split)');
    eq(shape(b), { action: 'update', shift_id: 't10', work_date: '2026-10-06', before: { in: '2026-10-06T08:02:38-07:00', out: null, breaks: [] }, after: { in: T_ISO, out: null, breaks: [] },
      times_status: 'pending', breaks_status: 'none', note: START_NOTE }, 'the start-only change of the running shift');
    // a job on the running shift rides along unchanged (the server copies before.job), and breaks it already took stay as they are
    const job = { id: 'j1', title: 'Trimmer', src: 'only' };
    const NJ = Object.assign(MSH('t10', '2026-10-06', '08:02:38', null, [['08:30', '08:40', 'rest']]), { job });
    const RJ = day6([C6, NJ]), pj = C.clockInTapPlan(ctxOf(RJ, ROW5, '17:35'));
    const bj = sendAll(pj, RJ, ROW5, 'Forgot to clock out')[1];
    eq([bj.before.job, bj.after.job, bj.after.breaks, bj.after.out, bj.note], [{ id: 'j1', title: 'Trimmer' }, { id: 'j1', title: 'Trimmer' }, C.snapBreaks(NJ.breaks), null, 'Forgot to clock out'], 'job and breaks as before; the manager\'s reason on both');
  });
  check('clock-in tap: with the next shift already finished the start is an ordinary start change (its end kept); with no next shift yet only the end goes, and the page says so plainly', () => {
    const pf = C.clockInTapPlan(ctxOf(ROW6F, ROW5, '17:35', { now: '2026-10-07T00:00:00Z' }));   // 5 PM, after its 4:30 PM clock-out
    ok(!pf.error, pf.error);
    eq(pf.wait, 'finished');
    const [a, b] = sendAll(pf, ROW6F, ROW5);
    eq(shape(a), END_EDIT);
    eq(shape(b), { action: 'update', shift_id: 't10', work_date: '2026-10-06', before: C.shiftSnap(N6F), after: { in: T_ISO, out: N6F.out, breaks: C.snapBreaks(N6F.breaks) },
      times_status: 'pending', breaks_status: 'none', note: START_NOTE });
    const pn = C.clockInTapPlan(ctxOf(ROW6N, ROW5, '17:35'));
    ok(!pn.error, pn.error);
    eq([pn.wait, pn.ops.map(x => x.day)], ['none', ['prev']], 'only the end');
    eq(sendAll(pn, ROW6N, ROW5).map(shape), [END_EDIT]);
    eq(C.tapSavedText(pn, { tz: C.TZ, when: 'at 9 AM today', name: 'Test Midnight' }),
      'Saved. Mon, Oct 5 ends at 5:35 PM, going to Gusto at 9 AM today. Test has not clocked in again today. Ask them to clock in, then use this again to move the start to 7:46 AM.');
    eq(C.tapNotInText('', pn.tap, C.TZ), 'They have not clocked in again today. Ask them to clock in, then use this again to move the start to 7:46 AM.', 'no name: they, never a guessed pronoun');
    eq(C.tapSavedText(C.clockInTapPlan(ctxOf(ROW6, ROW5, '17:35')), { tz: C.TZ, when: 'at 9 AM today' }),
      'Saved. Mon, Oct 5 ends at 5:35 PM, going to Gusto at 9 AM today. The start moves to 7:46 AM after they clock out.');
    eq(C.tapSavedText(pf, { tz: C.TZ, when: 'at 9 AM today' }), 'Saved. Mon, Oct 5 ends at 5:35 PM, going to Gusto at 9 AM today. The next shift starts at 7:46 AM, going to Gusto at 9 AM today.');
    // once the end waits here, the board says to use it again after they clock in, and the form opens on that end
    const waitEnd = sendAll(pn, ROW6N, ROW5)[0];
    const fx = C.tapFixed(pn.tap, ROW6N, [waitEnd]);
    ok(fx.end === waitEnd && !fx.start, 'the end waits');
    eq(C.clockInTapText(pn.tap, ROW6N, TODAY, fx), "The 7:46 AM tap likely was today's clock-in: it ended yesterday's open shift. The end of Mon, Oct 5 is fixed here; once they clock in again, use this again to move the start to 7:46 AM.");
    // they clocked in since: the end already waits with that time, so only the start goes
    const later = day6([C6, N6]);
    const pl = C.clockInTapPlan(ctxOf(later, ROW5, '17:35', { prev: { raw: ROW5, board: C.overlayDay(ROW5, [waitEnd], { today: TODAY }), edits: [waitEnd], neighbors: nbOf(ROW5, [ROW5, later]), around: [] } }));
    ok(!pl.error, pl.error);
    eq([pl.already, pl.wait, pl.ops.map(x => x.day)], [true, 'running', ['day']], 'the end is not sent twice');
    // and once the start waits too, the day is handled
    const sb = sendAll(C.clockInTapPlan(ctxOf(ROW6, ROW5, '17:35')), ROW6, ROW5)[1];
    ok(C.tapFixed(TAP(ROW6), ROW6, [waitEnd, sb]).start === sb, 'the start waits');
  });
  check('clock-in tap: the form refuses an end before the first day\'s start, at 11:59 PM or later, or missing, and every check the first-day fix makes', () => {
    const err = (endT, o, day) => C.clockInTapPlan(ctxOf(day || ROW6, ROW5, endT, o)).error;
    eq(err('10:30'), "The end must be after the shift's start (11:00 AM on Mon, Oct 5).");
    eq(err('11:00'), "The end must be after the shift's start (11:00 AM on Mon, Oct 5).");
    eq(err('23:59'), 'Give the time they really left, before 11:59 PM on Mon, Oct 5.');
    eq(err(''), 'Enter the real end time for Mon, Oct 5.');
    eq(err('14:45'), 'Mon, Oct 5: Breaks must be inside the shift (11:00 AM to 2:45 PM).', 'a break after the new end');
    eq(err('17:35', { fix: false }), 'Gusto ran this shift past midnight: it goes on as 12:00 AM to 7:46 AM on Tue, Oct 6 (likely a missed clock-out). Fix its end time in Gusto.', 'a sign-in the worker will not serve yet');
    eq(err('17:35', { prev: { raw: null } }), 'Mon, Oct 5 is not loaded here. Show it on the board, then try again.');
    eq(err('17:35', {}, day6([C6, N6], [])), 'This day no longer looks like a clock-in tap (Gusto may have changed). Reload it and check again.');
    // the server's stand-in: an end missing on a finished shift, a start-only change that changes more, or nothing
    const sub = (raw, sid, after) => C.submitEdit([], raw, { shift_id: sid, action: 'update', after, note: null }, { email: who.email, now: NOW_T });
    eq(sub(ROW6F, 't10', { in: T_ISO, out: null, breaks: C.snapBreaks(N6F.breaks) }).error, 'Enter an end time.', 'a finished shift needs its end');
    eq(sub(ROW6, 't10', { in: T_ISO, out: null, breaks: [{ start: '2026-10-06T08:30:00-07:00', end: '2026-10-06T08:40:00-07:00', kind: 'rest' }] }).error,
      'This shift is still clocked in, so only its start can change now. Change its breaks or job after they clock out.');
    eq(sub(ROW6, 't10', { in: N6.in, out: null, breaks: [] }).error, 'Nothing changed: the shift already starts then.');
    eq(sub(ROW6, 't10', { in: '2026-10-05T07:46:00-07:00', out: null, breaks: [] }).error, 'The start must be on Tue, Oct 6.');
    ok(sub(ROW6, 't10', { in: T_ISO, out: null, breaks: [] }).ok, 'the start alone goes');
  });
  check('clock-in tap: a start waiting for the clock-out reads "Waiting for clock-out", is Pending, never Late while Gusto shows the shift running, and counts from the first run after the clock-out', () => {
    const b = sendAll(C.clockInTapPlan(ctxOf(ROW6, ROW5, '17:35')), ROW6, ROW5)[1];
    try {
      C.setShiftOutOf(() => null);                       // Gusto still shows it running
      ok(C.isStartOnly(b) && C.startWaits(b), 'waiting');
      eq(C.editPartLines(b, C.TZ, NOW_T), ['Waiting for clock-out: start moves to 7:46 AM after they clock out']);
      eq(C.describeEdit(b, C.TZ), ['Start 8:02 AM → 7:46 AM']);
      ok(C.editTip(b, C.TZ, NOW_T).includes('Waiting for clock-out: start moves to 7:46 AM after they clock out'), 'the Pending pill\'s bubble says it');
      for (const t of ['2026-10-06T17:00:00Z', '2026-10-07T03:00:00Z', '2026-10-09T15:00:00Z', '2026-10-20T15:00:00Z']) eq(C.editLate(b, t), false, 'never Late while it runs: ' + t);
      // the board: the shift starts at the tap and is still clocked in, Pending
      const shown = OV(ROW6, [b], TODAY);
      const s = shown.shifts.find(x => String(x.id) === 't10');
      eq([s.in, s.out, shown.edit.pending.map(e => e.id)], [T_ISO, null, [b.id]]);
      C.setShiftOutOf(null);                             // the day not known: still waiting, never Late
      ok(C.startWaits(b) && !C.editLate(b, '2026-10-20T15:00:00Z'), 'not known');
      // Gusto shows the clock-out at 4:30 PM: the first run after it is 5 PM; Late half an hour after that
      const OUT = '2026-10-06T16:30:00-07:00';
      C.setShiftOutOf(() => OUT);
      ok(!C.startWaits(b), 'no longer waiting');
      eq(C.editPartLines(b, C.TZ, '2026-10-06T23:35:00Z'), ['Start: going to Gusto at 5 PM today']);
      eq([C.editLate(b, '2026-10-07T00:29:00Z'), C.editLate(b, '2026-10-07T00:30:00Z')], [false, true], 'Late from 5:30 PM');
      const out = OV(day6([C6, Object.assign({}, N6, { out: OUT, span_min: 507, worked_min: 507 })]), [b], TODAY).shifts.find(x => String(x.id) === 't10');
      eq([out.in, out.out], [T_ISO, OUT], 'the board keeps Gusto\'s clock-out');
      // the page tells the core where each shift's clock-out stands, and its Late pill reads C.editLate
      const app = block('ts-app');
      ok(/C\.setShiftOutOf\(e => \{ const r = S\.rows\.get\(e\.day_id\), s = r && \(r\.shifts \|\| \[\]\)\.find\(x => x && String\(x\.id\) === String\(e\.shift_id\)\); return s \? s\.out \|\| null : undefined; \}\);/.test(app), 'setShiftOutOf');
      ok(/ed\.pending\.every\(e => C\.editLate\(e, now\)\) \? 'Late' : 'Pending'/.test(appFn('editPills')), 'the pill');
      // (review 2026-11-09) while the worker holds 'start-after-clockout' it waits for a run Gianni watches, never Late,
      // and only once Gusto shows the clock-out (before that it waits for the clock-out)
      C.setStartHeld(() => true);
      ok(C.startIsHeld(b) && !C.editLate(b, '2026-10-07T00:30:00Z') && !C.editLate(b, '2026-10-20T15:00:00Z'), 'held: never Late');
      eq(C.editPartLines(b, C.TZ, '2026-10-07T00:30:00Z'), ['Start: waits for the first run of this kind Gianni watches']);
      C.setShiftOutOf(() => null);
      ok(!C.startIsHeld(b) && C.startWaits(b), 'still running: it waits for the clock-out, not for the held run');
      eq(C.editPartLines(b, C.TZ, NOW_T), ['Waiting for clock-out: start moves to 7:46 AM after they clock out']);
      ok(/C\.setStartHeld\(e => \{ const r = S\.rows\.get\(e\.day_id\), reg = e\.region \|\| \(r \? rowRegion\(r\) : 'CA'\); return !EDIT_PROVEN\.startAfterClockout \|\| \(reg === 'NY' && !EDIT_PROVEN\.nyStartAfterClockout\); \}\);/.test(app)
        && /startAfterClockout: true, nyStartAfterClockout: false \};/.test(app), 'the page holds it like the worker, per region');
      // a server without supabase/ts-edit-start-waits.sql: "End is missing" for a start alone reads as not switched on yet
      ok(/op\.action === 'update' && op\.after && op\.after\.out == null && \/End is missing\/i\.test\(errText\(error\)\) \? 'Moving the start of a shift still clocked in is not switched on yet: change its start once they clock out\.'/.test(appFn('runEditOp')), 'not switched on yet');
    } finally { C.setShiftOutOf(null); C.setStartHeld(null); }
  });
  check('clock-in tap: the demo has one (a made-up person), whenever it is opened: spotted, both days in one pay period, the end from their note, and both changes go', () => {
    let builds = 0;
    for (let i = 0; i < 14 * 24; i += 13) {
      const t = Date.parse(NOW) + i * 3600000, d = D.build(t), today = d.todays.CA, at = ' (opened ' + new Date(t).toISOString() + ')';
      const rows = d.rows.filter(r => r.employee_name === 'Marigold Puddleby');
      const [d5, d6] = rows.filter(r => r.flags.some(f => f.code === 'midnight_split'));
      ok(d5 && d6 && C.addDays(d5.work_date, 1) === d6.work_date && d6.work_date < today, 'two days, both over' + at);
      const tap = C.clockInTap(d6, nbOf(d6, rows), { today });
      ok(tap && tap.samePeriod && tap.next && tap.next.out, 'spotted, one pay period, the next shift finished' + at);
      eq(C.fmtTime(tap.at, C.TZ), '7:46 AM', at);
      eq(C.tapNoteEnd(d5, d6, tap), { min: 15 * 60 + 35, text: 'In 7 to 3:35, forgot to clock out' }, 'from their note' + at);
      builds++;
    }
    eq(builds, 26);
    const rows = demo.rows.filter(r => r.employee_name === 'Marigold Puddleby');
    const [d5, d6] = rows.filter(r => r.flags.some(f => f.code === 'midnight_split'));
    const plan = C.clockInTapPlan({ day: { raw: d6, board: d6, edits: [], neighbors: nbOf(d6, rows) }, prev: { raw: d5, board: d5, edits: [], neighbors: nbOf(d5, rows), around: [] },
      who: { email: 'demo.owner@wizardtrees.com', is_admin: true }, now: Date.parse(NOW), endT: '15:35', fix: true });
    ok(!plan.error, plan.error);
    eq([plan.wait, plan.ops.map(x => x.day)], ['finished', ['prev', 'day']]);
    let list = [];
    for (const x of plan.ops) {
      const r = C.submitEdit(list, x.day === 'prev' ? d5 : d6, { shift_id: x.op.shift_id, action: x.op.action, after: x.op.after, note: null, expect: x.op.expect }, { email: 'demo.owner@wizardtrees.com', now: Date.parse(NOW) });
      ok(r.ok, r.error); list = r.edits;
    }
    eq(list.map(e => [e.work_date, C.fmtTime(e.after.in, C.TZ), C.fmtTime(e.after.out, C.TZ), e.times_status]), [[d5.work_date, '7:00 AM', '3:35 PM', 'pending'], [d6.work_date, '7:46 AM', '4:27 PM', 'pending']]);
    ok(D.NAMES.includes('Marigold Puddleby'), 'a made-up name');
  });

  // the page's own code with stand-ins: the board's flag and button, and the form's Save through runEditOp
  const FIXED = Date.parse(NOW_T);
  class FD extends Date { constructor(...a) { super(...(a.length ? a : [FIXED])); } static now() { return FIXED; } }
  function tapPage(o) {
    const app = block('ts-app'), line = re => { const m = app.match(re); if (!m) throw new Error('not in the page: ' + re); return m[0]; };
    const code = [line(/\n  let tapIdx = new Map\(\);[^\n]*\n/), line(/\n  const minHhmm = [^\n]*\n/), line(/\n  const CROSS_OFF = [^\n]*\n/), appFn('mayMidnight'), appFn('mayCross'),
      ...['tapOfRaw', 'tapPrev', 'tapEdits', 'mayTap', 'withTaps', 'tapBtn', 'tapOffered', 'resetTap', 'tapFocus', 'openTapForm', 'tapHtml', 'tapPlanNow', 'edSaveTap'].map(appFn),
      'return { withTaps, tapBtn, openTapForm, tapHtml, edSaveTap, tapOffered, idx: () => tapIdx };'].join('\n');
    const env = { C, h: C.h, S: o.S, E: o.E, DEMO: true, Date: FD, mayEdit: w => w !== 'midnight' || o.midnight !== false, canEditRow: () => true, rowRegion: r => r.region || C.regionOfCompany(r.company),
      editsFor: id => o.list().filter(e => e.day_id === id), refreshDay: async () => ({ ok: true }),
      boardRow: r => C.overlayDay(r, o.list().filter(e => e.day_id === r.id), { today: TODAY }), rawNeighbors: r => nbOf(r, [...o.S.rows.values()]), neighborShifts: () => [],
      actor: () => who, rowToday: () => TODAY, NOTE_FIRST: 'Save the note first.', $: () => null,
      runEditOp: async (raw, op, note) => {
        if (o.fail && o.fail(op)) return { error: 'Gusto test refusal' };
        const r = C.submitEdit(o.list(), raw, { shift_id: op.shift_id, action: op.action, after: op.after, note, expect: op.expect }, { email: who.email, now: NOW_T, id: 'tp-' + (o.sent.length + 1) });
        if (!r.ok) return { error: r.error };
        o.set(r.edits); o.sent.push({ day: raw.id, edit: r.edit });
        return { edit: r.edit };
      },
      fetchEdits: async () => true, render: () => {}, renderEditor: () => {}, closeEditor: () => { o.closed.n++; }, toast: m => o.toasts.push(m) };
    return new Function(...Object.keys(env), code)(...Object.values(env));
  }
  const tapEnv = (rows, extra) => {
    let list = [];
    const o = Object.assign({ S: { rows: new Map(rows.map(r => [r.id, r])) }, list: () => list, set: l => { list = l; }, sent: [], toasts: [], closed: { n: 0 } }, extra || {});
    o.E = { rowId: rows[rows.length - 1].id, entries: [], note: '', busy: false, loading: false, noteBusy: false, noteOpen: false, noteText: '', stamp: C.dayStamp(rows[rows.length - 1], []),
      tap: null, tapOpen: false, tapEnd: '', tapFrom: '', tapErr: '', tapBusy: false, tapStamp: '' };
    return Object.assign(o, { P: tapPage(o) });
  };
  check('clock-in tap on the board: the flag on the day after (Clock-in tap), the button only for whoever may make the fix, and no flag once the start change waits', () => {
    const env = tapEnv([ROW5, ROW6]);
    const out = env.P.withTaps([ROW5, ROW6]);
    eq(out[0], ROW5, 'the first day keeps only its own midnight flag');
    eq(out[1].flags.map(f => [f.code, f.msg]), [['midnight_split', C.MIDNIGHT_MSG.cont], ['clockin_tap', "The 7:46 AM tap likely was today's clock-in: it ended yesterday's open shift."]]);
    const btn = env.P.tapBtn(out[1], 'xs').html;
    ok(/data-act="tap-open" data-k="filifera:m1:2026-10-06"/.test(btn) && />7:46 AM was the clock-in for today<\/button>$/.test(btn), btn);
    eq(String(env.P.tapBtn(out[0], 'xs')), '', 'none on the first day');
    const mgr = tapEnv([ROW5, ROW6], { midnight: false });
    mgr.P.withTaps([ROW5, ROW6]);
    eq(String(mgr.P.tapBtn(out[1], 'xs')), '', 'a sign-in the first-day fix is not open to yet: the flag, no button');
    // the start change waiting: the flag goes (its Pending pill says the rest)
    const [a, b] = sendAll(C.clockInTapPlan(ctxOf(ROW6, ROW5, '17:35')), ROW6, ROW5);
    const done = tapEnv([ROW5, ROW6]); done.set([a, b]);
    eq(done.P.withTaps([ROW5, ROW6])[1].flags.map(f => f.code), ['midnight_split']);
    // the page: the flag on the table and the phone card (r.flags), the button under it, both gated like the first-day end fix
    ok(/return !!prev && \(tap\.samePeriod \|\| mayCross\(prev\)\) && mayMidnight\(raw\) && canEditRow\(raw\) && canEditRow\(prev\);/.test(appFn('mayTap')), 'mayTap: the first-day fix\'s rule (in two pay periods: mayCross, 2026-11-21)');
    ok(/tb = tapBtn\(r, 'xs'\)/.test(appFn('flagsCell')) && /\$\{tapBtn\(r, ''\)\}/.test(appFn('detailBody')), 'desktop and phone');
    ok(/case 'tap-open': openEditor\(d\.k, el, \{ tap: true \}\); break;/.test(src) && /case 'ed-tap-open': edTapOpen\(\); break;/.test(src)
      && /case 'ed-tap-cancel': edTapClose\(\); break;/.test(src) && /case 'ed-tap-save': edSaveTap\(\); break;/.test(src), 'wired');
    ok(/const tp = !en\.del && E\.tap && String\(E\.tap\.shift\.id\) === en\.id && raw && tapOffered\(raw\) \? tapHtml\(raw\) : '';/.test(appFn('carriedHtml')), 'the editor\'s carried part offers it');
    ok(/midnight: true, nyMidnight: false, midnightEnd: false,/.test(block('ts-app')), 'EDIT_PROVEN: the first-day fix in California only');
  });
  await acheck('clock-in tap: the form opens on the end from their note, and Save sends the end then the start through the page\'s own submit path (runEditOp), in that order', async () => {
    const env = tapEnv([ROW5, ROW6]);
    env.E.tap = C.clockInTap(ROW6, nbOf(ROW6), { today: TODAY });
    ok(env.P.tapOffered(ROW6), 'offered');
    env.P.openTapForm(ROW6);
    eq([env.E.tapOpen, env.E.tapEnd, env.E.tapFrom], [true, '17:35', 'In 11 To 5:35'], 'prefilled from the note');
    await env.P.edSaveTap();
    eq(env.E.tapErr, '');
    eq(env.sent.map(x => [x.day, x.edit.shift_id, x.edit.after.in, x.edit.after.out, x.edit.note]), [
      ['filifera:m1:2026-10-05', 't9', T5.in, '2026-10-05T17:35:00-07:00', 'Ended at 5:35 PM: the 7:46 AM tap the next morning was the clock-in'],
      ['filifera:m1:2026-10-06', 't10', T_ISO, null, START_NOTE]], 'the end, then the start');
    eq([env.closed.n, env.toasts], [1, ['Saved. Mon, Oct 5 ends at 5:35 PM, going to Gusto at 9 AM today. The start moves to 7:46 AM after they clock out.']]);
    // the form itself: the button, then the field, prefilled, with Save and Cancel
    const fe = tapEnv([ROW5, ROW6]);
    fe.E.tap = C.clockInTap(ROW6, nbOf(ROW6), { today: TODAY });
    const shut = fe.P.tapHtml(ROW6).html;
    ok(/data-act="ed-tap-open">7:46 AM was the clock-in for today<\/button>/.test(shut) && shut.includes('it ended yesterday'), shut);
    fe.P.openTapForm(ROW6);
    const open = fe.P.tapHtml(ROW6).html;
    ok(/<span>Yesterday(&#39;|&#x27;|')s real end<\/span><input type="time" step="60" id="edTapEnd" value="17:35" required>/.test(open) && /From their note: (&quot;|")In 11 To 5:35/.test(open)
      && /data-act="ed-tap-cancel"/.test(open) && /data-act="ed-tap-save"[^>]*>Save<\/button>/.test(open) && open.includes('the next shift starts at 7:46 AM (it moves once they clock out)'), open);
    const ne = tapEnv([ROW5, ROW6N]);
    ne.E.tap = C.clockInTap(ROW6N, nbOf(ROW6N, [ROW5, ROW6N]), { today: TODAY }); ne.P.openTapForm(ROW6N);
    ok(ne.P.tapHtml(ROW6N).html.includes('Test has not clocked in again today. Ask them to clock in, then use this again to move the start to 7:46 AM. Saving now fixes the end on Mon, Oct 5.'), 'no next shift yet: said before Save');
    // the start refused after the end went: the end stays, and a retry sends only the start
    const rf = tapEnv([ROW5, ROW6]);
    let refuse = true;
    rf.fail = op => refuse && op.shift_id === 't10';
    rf.E.tap = C.clockInTap(ROW6, nbOf(ROW6), { today: TODAY }); rf.P.openTapForm(ROW6);
    await rf.P.edSaveTap();
    eq([rf.sent.map(x => x.edit.shift_id), rf.E.tapErr, rf.closed.n], [['t9'], 'The end on Mon, Oct 5 is saved, but the start could not move: Gusto test refusal', 0]);
    refuse = false;
    await rf.P.edSaveTap();
    eq([rf.sent.map(x => x.edit.shift_id), rf.E.tapErr, rf.closed.n], [['t9', 't10'], '', 1], 'the retry sends only the start');
    // with a reason typed, it goes with both; something typed above stops it first
    const r2 = tapEnv([ROW5, ROW6]);
    r2.E.tap = C.clockInTap(ROW6, nbOf(ROW6), { today: TODAY }); r2.P.openTapForm(ROW6); r2.E.note = 'Forgot to clock out Monday';
    await r2.P.edSaveTap();
    eq(r2.sent.map(x => x.edit.note), ['Forgot to clock out Monday', 'Forgot to clock out Monday']);
    const r3 = tapEnv([ROW5, ROW6]);
    r3.E.tap = C.clockInTap(ROW6, nbOf(ROW6), { today: TODAY }); r3.P.openTapForm(ROW6);
    r3.E.entries = [{ key: 'e1', start: 'a', inT: '08:00', outT: '', breaks: [] }];
    await r3.P.edSaveTap();
    eq([r3.sent.length, r3.E.tapErr], [0, 'Save or cancel what you changed above first, then use this.']);
    // the end missing from the note: the field starts empty and Save asks for it
    const r4 = tapEnv([Object.assign({}, ROW5, { note: null }), ROW6]);
    r4.E.tap = C.clockInTap(ROW6, nbOf(ROW6), { today: TODAY }); r4.P.openTapForm(ROW6);
    eq(r4.E.tapEnd, '');
    await r4.P.edSaveTap();
    eq([r4.sent.length, r4.E.tapErr], [0, 'Enter the real end time for Mon, Oct 5.']);
  });
}

// ---------------------------------------------------------------------------------------------
// 26. (Gianni 2026-11-16, "yes to both") the whole of a forgotten clock-out run past midnight deleted at once (A), hours added
//     for someone with no time that day (B), and the last plain dropdowns made typable (C). Made-up people only.
// ---------------------------------------------------------------------------------------------
{
  const NOW_W = Date.parse('2026-10-08T18:00:00Z'), TODAY_W = '2026-10-08';
  const boss = { email: 'boss@wizardtrees.com', is_admin: true };
  // the incident's shape: no clock-in at 1 PM; at 4:35 PM a 4-second shift, then a clock-in left open overnight until a 7:03 AM tap,
  // which Gusto keeps as ONE id on two days
  const TINY = MSH('w-t', '2026-10-06', '16:35:00', '16:35:04');
  const RUN = MSH('w-r', '2026-10-06', '16:35:06', '23:59:59'), RUN2 = MSH('w-r', '2026-10-07', '00:00:00', '07:03:00');
  const WN = MROW('2026-10-06', [TINY, RUN], [MFLAG('start')]), WN1 = MROW('2026-10-07', [RUN2], [MFLAG('cont')]);
  const nbW = (raw, rows) => (rows || [WN, WN1]).filter(r => r.work_date === C.addDays(raw.work_date, -1) || r.work_date === C.addDays(raw.work_date, 1))
    .flatMap(r => r.shifts.filter(s => !s.hours_only && s.in).map(s => ({ id: String(s.id), in: s.in, out: s.out || null, date: r.work_date, breaks: s.breaks || [] })));
  const MID = { fix: true, end: true, whole: true };
  const entW = (raw, mid, nb, board, edits) => C.editorEntries(raw, board || raw, edits || [], boss, { today: TODAY_W, now: NOW_W, neighbors: nb || nbW(raw), midnight: mid || MID });
  const WHOLE_TXT = 'This deletes the whole shift from 4:35 PM Tue, Oct 6 to 7:03 AM Wed, Oct 7: 7 h 25 min on Tue, Oct 6 and 7 h 3 min on Wed, Oct 7 (14 h 28 min in all). Gusto kept it as one shift past midnight (likely a missed clock-out), so both days lose these hours.';
  const WHOLE_ASK = 'Delete the whole shift from 4:35 PM Tue, Oct 6 to 7:03 AM Wed, Oct 7? Both days lose its 14 h 28 min.';
  const SPLIT_DEL = 'Gusto ran this shift past midnight under one id, so deleting it would also take 12:00 AM to 7:03 AM on Wed, Oct 7. To fix a missed clock-out, give it its real end time instead (both days are fixed at once); to remove the whole shift, delete it in Gusto.';
  // the demo twin of ts_edit_submit, on a whole delete of the incident's runaway part (o.input, o.list; c: ctx over these)
  const subW = (row, o, c) => C.submitEdit((o && o.list) || [], row, Object.assign({ shift_id: 'w-r', action: 'delete', after: null, note: C.DELETE_WHOLE_NOTE, expect: [] }, (o && o.input) || {}),
    Object.assign({ email: boss.email, now: NOW_W, id: 'wd1', next: WN1 }, c || {}));
  // the server's words (and the demo twin's, with a full stop): ts_edit_submit in supabase/ts-edit-whole-shift-blank-day.sql
  const W_MSG = {
    flag: 'Only a shift the sync marked as a likely missed clock-out can be deleted as a whole here. Delete it in Gusto.',
    first: "Only the first day's part of a shift Gusto ran past midnight can be deleted as a whole. Change it in Gusto.",
    access: d => 'The rest of this shift (on ' + d + ') is not on a day you can change, so it cannot be deleted as a whole here. Delete it in Gusto.',
    gone: d => 'Gusto does not show the rest of this shift on ' + d + '. Reload after the next sync.',
    future: 'You cannot edit a day that has not happened yet.',
    open: d => 'The rest of this shift (on ' + d + ') is still clocked in, so it cannot be deleted here yet.',
    long: 'Gusto keeps this shift on more than two days under one id. Change it in Gusto.',
    period: d => 'The rest of this shift (on ' + d + ') is in the next pay period, so it cannot be deleted as a whole here. Fix it in Gusto.',
    busy: d => 'A change of this shift on ' + d + ' is waiting or was just sent to Gusto. Cancel it there, or reload after the next sync, then try again.',
    waits: d => 'This shift waits to be deleted as a whole from ' + d + '. Cancel that change first, or reload after the next sync.',
  };
  check('whole-shift delete (A): the incident (a 4-second shift, then a clock-in left open overnight) is fixed in one Save, the real 1:00 PM shift and the runaway deleted on both days', () => {
    const en = entW(WN);
    eq(en.map(e => [e.id, e.readonly || null, e.split ? e.split.role : null, e.split ? e.split.whole : null]), [['w-t', null, null, null], ['w-r', null, 'first', true]]);
    en[1].del = true; en[0].inT = '13:00'; en[0].outT = '16:35';
    const p = C.editPlan(WN, en, {});
    eq(p.errors, {}, 'nothing refused, so the good change goes with it');
    eq(p.ops.map(o => [o.type, o.action, o.shift_id, o.note || null, !!o.whole]), [['submit', 'update', 'w-t', null, false], ['submit', 'delete', 'w-r', C.DELETE_WHOLE_NOTE, true]]);
    eq([p.ops[0].after.in, p.ops[0].after.out], ['2026-10-06T13:00:00-07:00', TINY.out], 'the real shift, its end kept to the second');
    eq(C.DELETE_WHOLE_NOTE, 'Delete the whole shift on both days', 'the words the server and the worker read');
    eq([C.wholeText(en[1], C.TZ), C.wholeConfirmText(en[1], C.TZ)], [WHOLE_TXT, WHOLE_ASK]);
    eq(C.wholeMinutes(en[1], C.TZ), { first: 445, carried: 423, total: 868 }, "Gusto's minutes: its 11:59:59 PM counts as midnight");
    // meals come off each day's hours (rests are paid)
    const RM = MSH('w-r', '2026-10-06', '16:35:06', '23:59:59', [['18:00', '18:30', 'meal'], ['20:00', '20:10', 'rest']]), RM2 = MSH('w-r', '2026-10-07', '00:00:00', '07:03:00', [['01:00', '01:30', 'meal']]);
    const wm = MROW('2026-10-06', [RM], [MFLAG('start')]), em = entW(wm, MID, nbW(wm, [wm, MROW('2026-10-07', [RM2], [MFLAG('cont')])]))[0];
    eq([C.wholeMinutes(em, C.TZ), em.split.unpaidMin, em.split.otherBreaks.length], [{ first: 415, carried: 393, total: 808 }, 30, 1]);
    // without the whole delete (a sign-in it is not open to yet): the refusal of before, word for word, and nothing goes
    const old = entW(WN, { fix: true, end: true }); old[1].del = true; old[0].inT = '13:00';
    const po = C.editPlan(WN, old, {});
    eq([po.ops, old[1].split.whole], [[], false]);
    eq(po.errors[old[1].key].map(e => [e.code, e.msg]), [['split_delete', SPLIT_DEL]]);
    eq(C.planErrorSummary(old, po.errors, C.TZ), [{ key: old[1].key, label: 'Shift 2 (4:35 PM - 11:59 PM)', msg: SPLIT_DEL }], 'named next to Save, as the editor names it');
    for (const t of [WHOLE_TXT, WHOLE_ASK, C.describeEdit(subW(WN).edit, C.TZ)[0]]) ok(!/[–—]/.test(t), 'no en or em dash: ' + t);
  });
  check('whole-shift delete: offered only on the first day of a forgotten clock-out in one pay period whose 12:00 AM part has a clock-out, to a sign-in the page lets send one', () => {
    const w = (raw, nb, mid) => { const e = entW(raw, mid, nb).find(x => x.id === 'w-r'); return e && e.split ? e.split.whole : null; };
    eq(w(WN), true, 'the incident');
    eq(w(MROW('2026-10-06', [TINY, RUN])), false, 'real overnight work (no midnight_split flag)');
    const FRI = MROW('2026-10-09', [MSH('w-r', '2026-10-09', '16:35:06', '23:59:59')], [MFLAG('start')]);
    eq(w(FRI, [{ id: 'w-r', in: '2026-10-10T00:00:00-07:00', out: '2026-10-10T07:03:00-07:00', date: '2026-10-10', breaks: [] }]), false, 'the other part in the next pay period (Fri Oct 9 into Sat Oct 10)');
    eq(w(WN, [Object.assign({}, nbW(WN)[0], { out: '2026-10-07T23:59:59-07:00' })]), false, "a chain over more than two days ('long')");
    eq(w(WN, [Object.assign({}, nbW(WN)[0], { out: null })]), false, 'the 12:00 AM part still clocked in');
    eq(w(WN, null, { fix: true, end: true }), false, 'a sign-in it is not open to (mayWhole)');
    eq(w(WN, null, { fix: false, end: false, whole: true }), true, 'whole alone (fix not open to this sign-in) still offers it');
    // the day's flag can come from yesterday's runaway part: this shift must look forgotten itself (the server's check 4b)
    const nbAt = (inT, outT, extra) => [{ id: 'w-r', in: '2026-10-07T' + inT + '-07:00', out: '2026-10-07T' + outT + '-07:00', date: '2026-10-07', breaks: [] }].concat(extra || []);
    const at = t => MROW('2026-10-06', [MSH('w-r', '2026-10-06', t, '23:59:59')], [MFLAG('start')]);
    eq(w(at('22:00:00'), nbAt('00:00:00', '06:00:00')), false, 'an 8 h overnight shift on a day flagged for another shift');
    eq(w(at('22:00:00'), nbAt('00:00:00', '06:00:00', [{ id: 'w-n', in: '2026-10-07T06:00:10-07:00', out: '2026-10-07T14:00:00-07:00', date: '2026-10-07', breaks: [] }])), true, 'clocked back in 10 seconds after its end');
    eq(w(at('22:00:00'), nbAt('00:00:00', '06:00:00', [{ id: 'w-n', in: '2026-10-07T06:05:01-07:00', out: '2026-10-07T14:00:00-07:00', date: '2026-10-07', breaks: [] }])), false, 'back in 5 min 1 s after');
    eq(w(at('17:03:00'), nbAt('00:00:00', '07:03:00')), false, 'exactly 14 h');
    eq(w(at('17:02:00'), nbAt('00:00:00', '07:03:00')), true, '14 h 1 min');
    const c = entW(WN1)[0];
    eq([c.readonly, c.split.role, c.split.whole], ['carried', 'carried', false], 'never from the 12:00 AM part');
  });
  check('whole-shift delete: Save reads the day after once more, and nothing goes when its 12:00 AM part is not what the editor showed and the question named (2026-11-16 review)', () => {
    const en = entW(WN)[1];
    eq([en.split.whole, C.wholeRestSame(en, WN1)], [true, true], 'as the editor showed it');
    const later = MROW('2026-10-07', [MSH('w-r', '2026-10-07', '00:00:00', '09:15:00')], [MFLAG('cont')]);
    const meal = MROW('2026-10-07', [MSH('w-r', '2026-10-07', '00:00:00', '07:03:00', [['01:00', '01:30', 'meal']])], [MFLAG('cont')]);
    const other = MROW('2026-10-07', [MSH('w-x', '2026-10-07', '00:00:00', '07:03:00')], [MFLAG('cont')]);
    eq([later, meal, other, null, WN].map(r => C.wholeRestSame(en, r)), [false, false, false, false, false], 'a later clock-out, a meal added, the part gone (another id, or no day), another day');
    eq(C.wholeRestSame(en, MROW('2026-10-07', [MSH('w-r', '2026-10-07', '00:00:00', '07:03:40')], [MFLAG('cont')])), true, 'to the minute, as everywhere');
    const sv = appFn('saveDayEdits');
    ok(/const restOp = wholeOp \|\| plan\.ops\.find\(o => o\.cross\);\s*const wen = restOp \? edEntry\(restOp\.key\) : null;/.test(sv) && /const nx = await readNextDay\(raw\)/.test(sv) && /!nx\.ok \|\| !C\.wholeRestSame\(wen, nx\.row\)/.test(sv)
      && sv.indexOf('await refreshDay(k)') < sv.indexOf('readNextDay(raw)') && sv.indexOf('readNextDay(raw)') < sv.indexOf('runEditOp('), 'read after the day itself, before anything is sent');
    ok(sv.includes("'The rest of this shift on ' + nd + ' changed since you opened this day. Reload it and try again.'") && /E\.stale = nx\.ok;/.test(sv), 'said plainly, with Reload this day');
    const rn = appFn('readNextDay');
    ok(/if \(DEMO\) return \{ ok: true, row: dayRaw\(id\) \};/.test(rn) && /if \(\(S\.fetched \|\| \[\]\)\.some\(f => f\.from <= d && d <= f\.to\)\) \{ const r = await refreshDay\(id\);/.test(rn)
      && /sb\.from\('ts_days'\)\.select\('\*'\)\.eq\('id', id\)/.test(rn), 'a loaded day through refreshDay (the board gets it too), else read on its own');
  });
  // The page's own rule for a whole delete the worker holds (its C.setWholeHeld call), run as written
  function wholeHeldRule(proven) {
    const m = block('ts-app').match(/C\.setWholeHeld\((e => \{[\s\S]*?\})\);\n/);
    if (!m) throw new Error('no C.setWholeHeld in ts-app');
    return new Function('EDIT_PROVEN', 'dayRaw', 'rowRegion', 'C', 'return ' + m[1] + ';')(proven, () => null, r => r.region || C.regionOfCompany(r.company), C);
  }
  check('whole-shift delete: once saved it shows on both days (a copy on the day after), reads the same everywhere, and waits for the run Gianni watches', () => {
    const r = subW(WN, { input: { note: C.DELETE_WHOLE_NOTE + ': never worked' } });
    ok(r.ok, r.error);
    const wd = r.edit;
    eq(wd.before, Object.assign(C.shiftSnap(RUN), { carried: Object.assign(C.shiftSnap(RUN2), { date: '2026-10-07' }) }), 'before carries the 12:00 AM part');
    eq([wd.action, wd.after, wd.times_status, wd.breaks_status, wd.note, C.isWholeDelete(wd)], ['delete', null, 'none', 'pending', C.DELETE_WHOLE_NOTE + ': never worked', true]);
    const sh = C.wholeShadows([wd]);
    eq(sh.map(x => [x.id, x.day_id, x.work_date, x.shadow_of, x.before.in, x.before.out, C.isWholeDelete(x)]), [['wd1', 'filifera:m1:2026-10-07', '2026-10-07', 'wd1', RUN2.in, RUN2.out, false]]);
    eq([C.wholeShadows([Object.assign({}, wd, { cancelled_at: '2026-10-08T19:00:00Z' })]), C.wholeShadows([ED({ id: 'p1', action: 'delete', breaks_status: 'pending' })])], [[], []], 'none for a cancelled one or a plain delete');
    eq(C.nextDayId(WN), WN1.id);
    const out = C.overlayRows([WN, WN1], [wd].concat(sh), { now: NOW_W, todayOf: () => TODAY_W });
    eq(out.map(x => x.shifts.map(s => String(s.id))), [['w-t'], []], 'both parts go from the board');
    ok(out[1].deleted_all && out[0].edit.pending[0] === wd && out[1].edit.pending[0].id === 'wd1', 'Pending on both days');
    const words = 'Delete the whole shift from 4:35 PM Tue, Oct 6 to 7:03 AM Wed, Oct 7 (both days)';
    eq([C.describeEdit(wd, C.TZ), C.describeEdit(sh[0], C.TZ)], [[words], [words]], 'the same words on either day');
    // the 12:00 AM part's day: it goes with it, and that day's editor waits on it (no "End it at 11:59 PM")
    const ce = entW(WN1, MID, nbW(WN1), out[1], sh);
    eq([ce[0].readonly, ce[0].del, ce[0].pendingIds, ce[0].split.end], ['carried', true, ['wd1'], true]);
    // held until a supervised 'delete-split' run: it says so, and is never Late
    C.setWholeHeld(() => true);
    try {
      eq(C.editPartLines(wd, C.TZ, NOW_W), ['Deleting it: waits for the first run of this kind Gianni watches']);
      eq([C.editLate(wd, '2026-10-12T20:00:00Z'), C.wholeIsHeld(sh[0])], [false, true], 'never Late; its copy waits too');
      eq(C.saveMessage([{ op: { type: 'submit' }, edit: wd }], 'at noon today'), 'Saved. Deleting a whole shift waits for the first run Gianni watches, then goes to Gusto.');
      eq(C.saveMessage([{ op: { type: 'submit' }, edit: wd }, { op: { type: 'submit' }, edit: ED({ id: 'o1', times_status: 'pending' }) }], 'at noon today'),
        'Saved. It goes to Gusto at noon today and shows as Pending until then. Deleting the whole shift waits for the first run Gianni watches.');
    } finally { C.setWholeHeld(null); }
    eq(C.wholeIsHeld(wd), false, 'without the page\'s rule: not held');
    // the page's rule: held in California until CA:delete-split, in New York until NY:delete-split
    const held = proven => { const f = wholeHeldRule(proven); return [wd, Object.assign({}, wd, { region: 'NY', company: 'wtny' })].map(f); };
    eq([held({ midnightDelete: false, nyMidnightDelete: false }), held({ midnightDelete: true, nyMidnightDelete: false }), held({ midnightDelete: true, nyMidnightDelete: true })],
      [[true, true], [false, true], [false, false]]);
  });
  check('whole-shift delete: Keep this shift takes back one waiting (an update of the shift as Gusto has it, never "give its real end")', () => {
    const r = subW(WN, {}, { id: 'wd2' });
    const board = C.overlayDay(WN, [r.edit], { today: TODAY_W });
    const en = entW(WN, MID, nbW(WN), board, [r.edit]), run = en.find(x => x.id === 'w-r');
    eq([run.del, run.pendingIds, run.split.whole, run.readonly || null], [true, ['wd2'], true, null]);
    eq(C.editPlan(WN, en, {}), { ops: [], errors: {} }, 'left waiting: nothing to send');
    run.del = false;
    const p = C.editPlan(WN, en, {});
    eq(p.errors, {});
    eq(p.ops.map(o => [o.action, o.shift_id, o.after.in, o.after.out, o.expect]), [['update', 'w-r', RUN.in, RUN.out, ['wd2']]]);
    const back = C.submitEdit(r.edits, WN, { shift_id: 'w-r', action: 'update', after: p.ops[0].after, expect: ['wd2'] }, { email: boss.email, now: NOW_W + 60000, id: 'wd3' });
    ok(back.ok, back.error);
    eq([back.edits.find(x => x.id === 'wd2').cancelled_by, back.edit.times_status, back.edit.breaks_status], ['superseded', 'none', 'none'], 'the waiting delete is replaced');
  });
  check("whole-shift delete: the demo twin of ts_edit_submit keeps the 12:00 AM part, and refuses in the server's words everything the server refuses", () => {
    const err = (row, o, c) => subW(row, o, c).error;
    ok(subW(WN).ok, 'the incident goes');
    ok(C.isWholeDelete(subW(WN, { input: { note: 'delete the WHOLE shift on both days: none of it was work' } }).edit), 'the marker in any case, a reason after it');
    eq(err(MROW('2026-10-06', [TINY, RUN])), W_MSG.flag, 'real overnight work (no midnight_split flag)');
    eq(err(WN, { input: { shift_id: 'w-t' } }), W_MSG.first, 'a shift that does not end at 11:59:59 PM');
    eq(err(WN1, {}, { next: MROW('2026-10-08', [MSH('w-x', '2026-10-08', '08:00', '16:00')]) }), W_MSG.first, "from the 12:00 AM part's own day");
    eq([err(WN, {}, { next: null }), err(WN, {}, { canView: () => false })], [W_MSG.access('Wed Oct 7'), W_MSG.access('Wed Oct 7')], 'the day after not loaded, or no access to it');
    ok(subW(WN, {}, { canView: r => r.id === WN1.id }).ok, 'access to the day after');
    eq(err(WN, {}, { next: MROW('2026-10-07', [MSH('w-other', '2026-10-07', '00:00:00', '07:03:00')], [MFLAG('cont')]) }), W_MSG.gone('Wed Oct 7'), 'another id after midnight');
    eq(err(WN, {}, { today: '2026-10-06' }), W_MSG.future, 'the day after has not happened yet');
    eq(err(WN, {}, { next: MROW('2026-10-07', [MSH('w-r', '2026-10-07', '00:00:00', null)], [MFLAG('cont')]) }), W_MSG.open('Wed Oct 7'), 'still running');
    eq(err(WN, {}, { next: MROW('2026-10-07', [MSH('w-r', '2026-10-07', '00:00:00', '23:59:59')], [MFLAG('cont')]) }), W_MSG.long, 'more than two days');
    const F9 = MROW('2026-10-09', [MSH('w-r', '2026-10-09', '16:35:06', '23:59:59')], [MFLAG('start')]), S10 = MROW('2026-10-10', [MSH('w-r', '2026-10-10', '00:00:00', '07:03:00')], [MFLAG('cont')]);
    eq(err(F9, {}, { next: S10, today: '2026-10-12' }), W_MSG.period('Sat Oct 10'), 'the last day of a pay period');
    const endW = MED(WN1, RUN2, { id: 'e9', action: 'delete', after: null, note: C.END_AT_MIDNIGHT_NOTE, breaks_status: 'pending' });
    eq([err(WN, { list: [endW] }), err(WN, { list: [Object.assign({}, endW, { breaks_status: 'applied', breaks_applied_at: '2026-10-07T13:00:00Z' })] })], [W_MSG.busy('Wed Oct 7'), W_MSG.busy('Wed Oct 7')],
      'a change of the 12:00 AM part waiting, or sent since that day\'s last sync');
    ok(subW(WN, { list: [Object.assign({}, endW, { breaks_status: 'applied', breaks_applied_at: '2026-10-07T11:00:00Z' })] }).ok, 'one in Gusto before that sync: the day after already shows it');
    // the day after while one waits: no other change of that shift goes there, until it is cancelled
    const wd = subW(WN).edit, WAIT = W_MSG.waits('Tue Oct 6');
    const n1 = (list, input) => C.submitEdit(list, WN1, Object.assign({ shift_id: 'w-r', expect: [] }, input), { email: boss.email, now: NOW_W, id: 'wy' });
    eq([n1([wd], { action: 'update', after: Object.assign(C.shiftSnap(RUN2), { out: '2026-10-07T06:00:00-07:00' }) }).error, n1([wd], { action: 'delete', after: null, note: C.END_AT_MIDNIGHT_NOTE }).error,
      n1([wd], { action: 'note', after: null, note: 'Left at 6' }).error], [WAIT, WAIT, WAIT]);
    ok(n1([Object.assign({}, wd, { cancelled_at: '2026-10-08T18:05:00Z', breaks_status: 'cancelled' })], { action: 'note', after: null, note: 'Left at 6' }).ok, 'cancelled: the day after is free again');
    // no marker: a plain delete, as before (the page and the worker refuse it on a split part; the server keeps no carried part)
    const plain = subW(WN, { input: { note: null } });
    ok(plain.ok && !C.isWholeDelete(plain.edit) && !plain.edit.before.carried, 'no marker: nothing carried');
    eq(C.sqlDay('2026-10-07'), 'Wed Oct 7', "the server's to_char 'Dy Mon FMDD'");
    for (const m of Object.values(W_MSG).map(x => typeof x === 'function' ? x('Wed Oct 7') : x)) ok(!/[–—]/.test(m), 'no en or em dash: ' + m);
  });
  check("whole-shift delete on the demo's forgotten clock-out (made-up): offered to a sign-in it is open to, and the demo twin keeps the 12:00 AM part", () => {
    const rows = demo.rows.filter(r => r.employee_name === 'Cedar Puddlejump');
    const [mon, tue] = rows.filter(r => r.flags.some(f => f.code === 'midnight_split')).map(r => C.normRow(r));
    const nbOf = raw => rows.filter(r => r.work_date === C.addDays(raw.work_date, -1) || r.work_date === C.addDays(raw.work_date, 1))
      .flatMap(r => r.shifts.filter(s => !s.hours_only && s.in).map(s => ({ id: String(s.id), in: s.in, out: s.out || null, date: r.work_date, breaks: s.breaks || [] })));
    const me = { email: 'demo.owner@wizardtrees.com', is_admin: true };
    const en = C.editorEntries(mon, mon, [], me, { today: demo.todays.CA, now: Date.parse(NOW), neighbors: nbOf(mon), midnight: { fix: true, end: true, whole: true } });
    eq([en[0].split.role, en[0].split.whole], ['first', true]);
    en[0].del = true;
    const p = C.editPlan(mon, en, {});
    eq([p.errors, p.ops.map(o => [o.action, o.shift_id, o.note, o.whole])], [{}, [['delete', String(mon.shifts[0].id), C.DELETE_WHOLE_NOTE, true]]]);
    const r = C.submitEdit(demo.edits, mon, { shift_id: p.ops[0].shift_id, action: 'delete', after: null, note: p.ops[0].note, expect: p.ops[0].expect }, { email: me.email, now: Date.parse(NOW), id: 'demo-edit-990', next: tue });
    ok(r.ok, r.error);
    eq([r.edit.before.carried.date, r.edit.before.carried.in], [tue.work_date, tue.shifts[0].in]);
    ok(/^Delete the whole shift from .+ \(both days\)$/.test(C.describeEdit(r.edit, C.TZ)[0]), C.describeEdit(r.edit, C.TZ)[0]);
  });
  check('page: Delete the whole shift, its question before Save, its waiting copy on the day after, an older server, the shifts that stop Save, and who gets it (EDIT_PROVEN, 2026-11-16)', () => {
    const app = block('ts-app');
    const ep = new Function('return ' + app.match(/const EDIT_PROVEN = (\{[\s\S]*?\});/)[1])();
    eq(ep, { add: true, delete: true, ny: true, midnight: true, nyMidnight: false, midnightEnd: false, midnightDelete: false, nyMidnightDelete: false, midnightCross: false, nyMidnightCross: true,
      chainDelete: false, nyChainDelete: false, chainCross: false, nyChainCross: false, note: false, nyNote: false,
      job: true, nyJob: false, addJob: true, nyAddJob: false, startAfterClockout: true, nyStartAfterClockout: false }, 'EDIT_PROVEN as decided');
    ok(/function mayMidnight\(r\) \{ return mayEdit\('midnight'\) && \(rowRegion\(r\) !== 'NY' \|\| mayEdit\('nyMidnight'\)\); \}/.test(app), 'mayMidnight');
    ok(/function mayWhole\(r\) \{ return mayEdit\('midnightDelete'\) && \(rowRegion\(r\) !== 'NY' \|\| mayEdit\('nyMidnightDelete'\)\); \}/.test(app), 'mayWhole');
    eq((app.match(/mayEdit\('midnight'\)/g) || []).length, 1, "every gate goes through mayMidnight (the day's region)");
    ok(/fix: mayMidnight\(prev\), cross: mayCross\(prev\) \}\);/.test(appFn('tapPlanNow')), 'the clock-in tap fix too');
    const eh = appFn('entryHtml');
    ok(/\$\{whole \? 'Delete the whole shift' : 'Delete this shift'\}/.test(eh) && /const canDel = en\.kind !== 'shift' \|\| mayEdit\('delete'\);/.test(eh), 'the link reads Delete the whole shift; who may delete is unchanged');
    ok(/<s>\$\{times\}<\/s> and <s>\$\{'12:00 AM - ' \+ C\.fmtTime\(en\.split\.out, tz\) \+ ' on ' \+ C\.fmtDay\(en\.split\.date\)\}<\/s> will be deleted\./.test(eh) && /<p class="pd-fine ed-whole">\$\{C\.wholeText\(en, tz\)\}<\/p>/.test(eh), 'both parts struck, with what each day loses');
    const eb = appFn('editorBody');
    ok(/wen && wen\.split \? h`<span class="confirm">\$\{C\.wholeConfirmText\(wen, tz\)\}<\/span><button type="button" class="btn danger" data-act="ed-whole-yes">\$\{C\.wholeYesText\(wen\)\}<\/button><button type="button" class="btn" data-act="ed-whole-no">Go back<\/button>`/.test(eb), 'the question and its buttons');
    eq(C.wholeYesText({ split: { date: '2026-10-07', in: '2026-10-07T00:00:00-07:00', out: '2026-10-07T07:03:00-07:00', otherBreaks: [] } }), 'Delete both days', 'two days: as before (2026-12-04: a run-on shift names how many)');
    ok(/case 'ed-whole-yes': saveDayEdits\(\{ wholeOk: true \}\); break;/.test(app) && /case 'ed-whole-no': E\.confirm = ''; renderEditor\(\); break;/.test(app), 'wired');
    const sv = appFn('saveDayEdits');
    ok(/const wholeOp = plan\.ops\.find\(o => o\.whole\);\s*if \(wholeOp && !\(opts && opts\.wholeOk\)\) \{\s*E\.confirm = 'whole'; E\.wholeKey = wholeOp\.key;/.test(sv) && sv.indexOf("E.confirm = 'whole'") < sv.indexOf('await refreshDay(k)'), 'asked before anything is read again or sent');
    ok(/if \(op\.whole && !\(res\.edit && res\.edit\.before && res\.edit\.before\.carried\)\) \{/.test(sv) && /await runEditOp\(raw, \{ type: 'cancel', key: op\.key, id: res\.edit\.id \}, ''\);/.test(sv) && /en\.err = WHOLE_OFF;/.test(sv)
      && app.includes("const WHOLE_OFF = 'Deleting a whole shift is not switched on yet: delete it in Gusto.';"), 'a server older than the SQL file: taken back at once, and said plainly');
    ok(/for \(const e of C\.wholeShadows\(\[\.\.\.S\.edits\.values\(\)\]\)\) put\(e\);/.test(appFn('editIndex')), "the day after gets its copy (only the board's index; S.edits keeps the real ones)");
    ok(/if \(E\.confirm === 'close' \|\| E\.confirm === 'whole'\) \{ E\.confirm = ''; renderEditor\(\); return; \}/.test(appFn('onEditorInput')), 'typing takes the question back');
    const ch = appFn('carriedHtml'), ct = appFn('carriedText');
    ok(/Goes with the whole shift deleted from \$\{prevDay\} \(waiting to go to Gusto\)\./.test(ch) && /\(en\.pendingIds \|\| \[\]\)\.some\(id => C\.isWholeDelete\(S\.edits\.get\(id\)\)\)/.test(ch), 'the day after: it goes with it, no buttons');
    ok(/const wholeOk = canOpen && \(en\.split\.samePeriod \? mayWhole\(prevRow\) : !!\(en\.split\.chain && en\.split\.chain\.ok\) && mayChainCross\(prevRow\)\) && !!\(en\.orig && en\.orig\.out\);/.test(ch) && /To remove the whole shift instead \(when none of it was work\), open ' \+ prevDay \+ ' and use Delete the whole shift\./.test(ct), 'and says where to delete it as a whole');
    ok(/next: op\.whole \|\| op\.action === 'update' \? dayRaw\(C\.nextDayId\(raw\)\) : null/.test(appFn('runEditOp')), 'demo: the day after goes with it (and with every update, which the server reads for the end fix of a shift that ran into the next pay period, 2026-11-21)');
    ok(/if \(fx\.start \|\| fx\.whole\) return r;/.test(appFn('withTaps')) && /return !fx\.start && !fx\.whole;/.test(appFn('tapOffered')), 'no clock-in tap fix on a shift that goes as a whole');
    ok(/E\.err = PLAN_ERR; E\.errList = C\.planErrorSummary\(E\.entries, plan\.errors, C\.rowTz\(raw0\)\);/.test(sv) && app.includes("const PLAN_ERR = 'Nothing was saved. Fix the shift named below, then save again.';"), 'what stops Save, named next to it (all or nothing, as before)');
    ok(/E\.err === PLAN_ERR && E\.errList && E\.errList\.length \? h`<ul class="ed-errs">\$\{E\.errList\.map\(x => h`<li><b>\$\{x\.label\}<\/b>: \$\{x\.msg\}<\/li>`\)\}<\/ul>`/.test(eb), 'as a list in the error line');
    ok(/box\.scrollIntoView\(\{ block: 'nearest' \}\)/.test(sv) && /const keep = box && box\.querySelector\('\[data-act="ed-undel"\]'\); if \(keep\) keep\.focus\(\);/.test(sv), "the first one brought into view; a deleted one's Keep this shift focused");
    ok(/E\.errList = \[\]/.test(appFn('closeEditor')) && /E\.errList = \[\]/.test(appFn('openEditor')), 'a fresh list for every day');
  });
  // its twins: the worker's marker and kind (~/gusto-sync/ts-edit-plan.mjs), the daily list's words (ts-edit-mail.mjs), the SQL file
  {
    const dir = process.env.TS_GUSTO_SYNC_DIR || path.join(os.homedir(), 'gusto-sync'), where = dir.replace(os.homedir(), '~');
    check('the worker reads the same marker and knows the new kind (where ' + where + ' has the worker)', () => {
      const f = path.join(dir, 'ts-edit-plan.mjs');
      if (!fs.existsSync(f)) { console.log('          (skipped: no ' + where + '/ts-edit-plan.mjs here)'); return true; }
      const t = fs.readFileSync(f, 'utf8');
      ok(t.includes("export const DELETE_WHOLE_NOTE = '" + C.DELETE_WHOLE_NOTE + "';"), "the worker's DELETE_WHOLE_NOTE is not the page's");
      ok(t.includes("'delete-split'"), "the worker has no 'delete-split' write kind");
    });
    let mail = null;
    try { const f = path.join(dir, 'ts-edit-mail.mjs'); mail = fs.existsSync(f) ? await import(pathToFileURL(f).href) : null; } catch (e) { mail = null; }
    check('a whole-shift delete reads the same way in the daily list (where ' + where + ' knows them)', () => {
      const e = subW(WN).edit;
      const got = mail && typeof mail.describeChange === 'function' ? (mail.describeChange(e) || [])[0] || '' : '';
      if (!/^Delete the whole shift from /.test(got)) { console.log('          (skipped: the daily list in ' + where + ' does not read whole-shift deletes yet)'); return true; }
      ok(/ \(both days\)$/.test(got), got);
    });
    check('supabase/ts-edit-whole-shift-blank-day.sql (once it is in the folder) carries the marker and the refusals the page and its demo twin say', () => {
      const f = path.join(ROOT, 'supabase', 'ts-edit-whole-shift-blank-day.sql');
      if (!fs.existsSync(f)) { console.log('          (skipped: supabase/ts-edit-whole-shift-blank-day.sql is not here yet)'); return true; }
      const t = fs.readFileSync(f, 'utf8'), q = s => s.replace(/'/g, "''").replace(/\.$/, '');
      const words = [C.DELETE_WHOLE_NOTE, 'v_whole', 'v_blank', 'v_start_only', 'No such day, or you cannot edit it', W_MSG.flag, W_MSG.first, W_MSG.long, 'You cannot edit a day that has not happened yet',
        'The rest of this shift (on ', ') is not on a day you can change, so it cannot be deleted as a whole here. Delete it in Gusto', 'Gusto does not show the rest of this shift on ', '. Reload after the next sync',
        ') is still clocked in, so it cannot be deleted here yet', ') is in the next pay period, so it cannot be deleted as a whole here. Fix it in Gusto',
        ' is waiting or was just sent to Gusto. Cancel it there, or reload after the next sync, then try again', 'This shift waits to be deleted as a whole from ', '. Cancel that change first, or reload after the next sync'];
      // the refusals as the server raises them (not only in its comments)
      const raised = t.split('\n').filter(l => /raise exception '/.test(l)).join('\n');
      const missing = words.filter(w => w === C.DELETE_WHOLE_NOTE || /^v_/.test(w) ? !t.includes(w) : !raised.includes(q(w)));
      ok(!missing.length, 'not in the SQL file: ' + J(missing));
    });
  }

  // ---------- B: hours for someone with no time that day ----------
  const PB = { company: 'filifera', employee_uuid: 'b1', name: 'Test Alpha', department: 'Trim', job_title: 'Trimmer', active: true };
  const ADDB = o => ED(Object.assign({ id: 'a1', day_id: 'filifera:b1:2026-10-06', employee_uuid: 'b1', shift_id: null, action: 'add', before: null, after: AFTER('13:00', '16:30'), times_status: 'pending' }, o));
  check('hours for someone with no time that day (B): the blank day, and the board\'s row for an add that waits there', () => {
    const b = C.blankDay(PB, '2026-10-06');
    eq([b.id, b.company, b.region, b.employee_uuid, b.employee_name, b.department, b.work_date, b.shifts, b.flags, b.synced_at, b.blank, b.worked_min],
      ['filifera:b1:2026-10-06', 'filifera', 'CA', 'b1', 'Test Alpha', 'Trim', '2026-10-06', [], [], null, true, 0], 'the id the sync gives that day later (company:uuid:date)');
    eq([C.blankDay(Object.assign({}, PB, { department: null }), '2026-10-06').department, C.blankDay(PB, '2026-10-06', { department: 'Packaging' }).department,
      C.blankDay({ company: 'wtny', employee_uuid: 'n1', name: '' }, '2026-10-06').region], [C.NO_DEPT, 'Packaging', 'NY']);
    const rowsOf = (rows, edits, people) => C.pendingBlankRows(rows, edits, people || [PB]).map(r => [r.id, r.department, r.blank]);
    eq(rowsOf(new Map(), [ADDB()]), [['filifera:b1:2026-10-06', 'Trim', true]]);
    eq(rowsOf(new Map(), [ADDB(), ADDB({ id: 'a2', after: AFTER('17:00', '18:00') })]).length, 1, 'one row a day');
    eq([rowsOf(new Map([['filifera:b1:2026-10-06', {}]]), [ADDB()]), rowsOf(new Set(['filifera:b1:2026-10-06']), [ADDB()])], [[], []], 'the sync wrote the day: its row wins (a Map or a Set of ids)');
    eq(rowsOf(new Map(), [ADDB({ cancelled_at: '2026-10-07T16:00:00Z', times_status: 'cancelled' })]), [], 'cancelled');
    eq(rowsOf(new Map(), [ADDB({ action: 'update', shift_id: 's1' })]), [], 'only adds');
    eq(rowsOf(new Map(), [ADDB()], []), [], 'a person the page does not know');
    eq(rowsOf(new Map(), [ADDB({ department: 'Packaging' })]), [['filifera:b1:2026-10-06', 'Packaging', true]], "the edit's department");
    // (2026-11-16 review) an add applied before its company's last sync is no longer on its way: that sync wrote the day if Gusto
    // had the shift, so with still no row Gusto has no time that day now (deleted since), and drawing it would be a ghost
    const APPLIED = o => ADDB(Object.assign({ times_status: 'applied', times_applied_at: '2026-10-07T13:00:00Z', breaks_status: 'none' }, o));
    const rowsAt = (edits, co) => C.pendingBlankRows(new Map(), edits, [PB], co).map(r => r.id);
    const CO = at => [{ key: 'filifera', last_sync_at: at }, { key: 'slane', last_sync_at: '2026-10-07T20:00:00Z' }];
    eq([rowsAt([APPLIED()]), rowsAt([APPLIED()], CO('2026-10-07T12:45:00Z')), rowsAt([APPLIED()], CO(null)), rowsAt([APPLIED()], [])].map(x => x.length), [1, 1, 1, 1],
      'Sent until a sync of its own company runs after it (no sync time known: kept, as before)');
    eq(rowsAt([APPLIED()], CO('2026-10-07T13:15:00Z')), [], 'a sync since, and still no day: no ghost of hours Gusto does not have');
    eq([rowsAt([ADDB({ breaks_status: 'none' })], CO('2026-10-07T13:15:00Z')), rowsAt([APPLIED({ times_status: 'conflict' })], CO('2026-10-07T13:15:00Z')),
      rowsAt([APPLIED({ times_status: 'failed' })], CO('2026-10-07T13:15:00Z')), rowsAt([APPLIED({ breaks_status: 'pending' })], CO('2026-10-07T13:15:00Z'))].map(x => x.length), [1, 1, 1, 1],
      'waiting, Needs a look, or a part still to go: kept');
    const row = C.pendingBlankRows(new Map(), [ADDB()], [PB])[0];
    const ov = C.overlayRows([row], [ADDB()], { now: Date.parse(NOW_N), todayOf: () => '2026-10-07' })[0];
    eq([ov.shifts.length, ov.worked_min, ov.edit.pending.map(e => e.id), ov.first_in, ov.last_out], [1, 210, ['a1'], EP('13:00'), EP('16:30')], 'the waiting add with its hours, Pending');
    const sent = C.overlayRows([row], [ADDB({ times_status: 'applied', times_applied_at: '2026-10-07T13:00:00Z' })], { now: Date.parse(NOW_N), todayOf: () => '2026-10-07' })[0];
    eq([sent.worked_min, sent.edit.sent], [210, true], 'Sent, until the sync writes the day');
  });
  check('hours for someone with no time that day: the editor sends one add, and the demo twin takes only an add on a blank day', () => {
    const b = C.blankDay(PB, '2026-10-06');
    const pl = C.editPlan(b, [Object.assign(C.newEntry('e1'), { inT: '13:00', outT: '16:30' })], {});
    eq([pl.errors, pl.ops.map(o => [o.type, o.action, o.shift_id, o.after.in, o.after.out])], [{}, [['submit', 'add', null, EP('13:00'), EP('16:30')]]]);
    const ctxB = { email: boss.email, now: Date.parse(NOW_N), today: '2026-10-07', id: 'b-1' };
    const r = C.submitEdit([], b, { shift_id: null, action: 'add', after: pl.ops[0].after }, ctxB);
    ok(r.ok && r.edit.day_id === b.id && r.edit.department === 'Trim' && r.edit.times_status === 'pending', r.error);
    for (const [action, extra] of [['update', { shift_id: 'x1', after: AFTER('13:00', '16:30') }], ['delete', { shift_id: 'x1' }], ['note', { shift_id: 'x1', note: 'hi' }]])
      eq(C.submitEdit([], b, Object.assign({ action }, extra), ctxB).error, 'No such day, or you cannot edit it.', action + ' on a blank day');
    eq(C.submitEdit(r.edits, b, { shift_id: null, action: 'add', after: pl.ops[0].after }, Object.assign({}, ctxB, { id: 'b-2' })).error, 'This shift is already waiting to be added.', 'the same add twice');
    eq(C.submitEdit([], b, { shift_id: null, action: 'add', after: pl.ops[0].after }, Object.assign({}, ctxB, { today: '2026-11-20' })).error, 'Only the current and previous pay periods can be edited.', 'the window, as any day');
  });
  check('+ Add time lists the active people of the tab\'s region this sign-in can see, in the open view, with labels that never repeat', () => {
    const ppl = [
      { company: 'filifera', employee_uuid: 'p1', name: 'Test Alpha', department: 'Trim', active: true },
      { company: 'slane', employee_uuid: 'p2', name: 'Test Bravo', department: 'Trim', active: true },
      { company: 'filifera', employee_uuid: 'p3', name: 'Test Charlie', department: 'Trim', active: false },
      { company: 'wtny', employee_uuid: 'p4', name: 'Test Delta', department: 'Packaging', active: true },
      { company: 'filifera', employee_uuid: 'p5', name: 'Test Echo', department: 'Office', active: true },
      { company: 'filifera', employee_uuid: 'p6', name: 'Test Twin', department: 'Trim', active: true },
      { company: 'filifera', employee_uuid: 'p7', name: 'Test Twin', department: 'Office', active: true },
      { company: 'filifera', employee_uuid: 'p8', name: 'Test Twin', department: 'Trim', active: true },
      { company: 'filifera', employee_uuid: 'p9', name: '', department: 'Trim', active: true },
    ];
    const lab = (v, o) => C.addablePeople(ppl, v, Object.assign({ region: 'CA' }, o)).map(x => x.label);
    eq(lab(null), ['No name in Gusto · Filifera', 'Test Alpha · Filifera', 'Test Bravo · Slane', 'Test Echo · Filifera', 'Test Twin · Filifera · Trim', 'Test Twin · Filifera · Office', 'Test Twin · Filifera · Trim (2)'],
      'never someone who left; the company when more than one is listed, then the department, then a number');
    eq([lab(null, { region: 'NY' }), lab(null, { region: 'NY', ny: true })], [[], ['Test Delta']], 'New York only when New York is open to this sign-in (one company: no company in the label)');
    const mgr = { email: 'm@wizardtrees.com', is_admin: false, active: true, grants: [{ company: 'filifera', department: 'Trim' }] };
    eq(lab(mgr), ['No name in Gusto', 'Test Alpha', 'Test Twin · Trim', 'Test Twin · Trim (2)'], 'only who this sign-in can see');
    eq(lab({ email: 'x@wizardtrees.com', is_admin: false, active: false, grants: [{ company: '*', department: '*' }] }), [], 'a sign-in turned off: nobody');
    const view = { id: 'v1', label: 'Test view', members: [{ company: 'filifera', employee_uuid: 'p5' }, { company: 'slane', department: 'Trim' }] };
    eq(lab(null, { view }), ['Test Bravo · Slane', 'Test Echo · Filifera'], 'inside the open view');
    eq(C.addablePeople(ppl.slice(0, 2), null, { region: 'CA', companyName: k => k.toUpperCase() }).map(x => x.label), ['Test Alpha · FILIFERA', 'Test Bravo · SLANE'], "the page's company names");
    const labels = lab(null);
    eq(new Set(labels.map(l => l.toLowerCase())).size, labels.length, 'unique in any case, so typing one picks it');
  });
  check('demo: a made-up person with no time on a weekday in the window is offered under + Add time, and that day opens with one new shift that goes as an add', () => {
    const w = C.editWindow(demo.todays.CA), have = new Set(demo.rows.map(r => r.id));
    const list = C.addablePeople(demo.people, null, { region: 'CA' });
    let pick = null;
    for (const x of list) {
      for (const d of C.eachDate(w.from, w.to)) { const dw = C.dow(d); if (dw !== 0 && dw !== 6 && !have.has(x.person.company + ':' + x.person.employee_uuid + ':' + d)) { pick = { x, d }; break; } }
      if (pick) break;
    }
    ok(pick, 'one such day');
    const blank = C.blankDay(pick.x.person, pick.d), me = { email: 'demo.owner@wizardtrees.com', is_admin: true };
    const en = C.editorEntries(blank, blank, [], me, { today: demo.todays.CA, now: Date.parse(NOW), neighbors: [] });
    eq(en, [], 'no shifts of its own');
    en.push(Object.assign(C.newEntry('e1'), { inT: '13:00', outT: '16:30' }));   // the one openEditor adds ({ addShift: true })
    const p = C.editPlan(blank, en, {});
    eq(p.ops.map(o => [o.action, o.shift_id]), [['add', null]]);
    const r = C.submitEdit(demo.edits, blank, { shift_id: null, action: 'add', after: p.ops[0].after }, { email: me.email, now: Date.parse(NOW), id: 'demo-edit-991' });
    ok(r.ok, r.error);
    ok(C.pendingBlankRows(new Map(demo.rows.map(x => [x.id, x])), r.edits, demo.people).some(x => x.id === blank.id), 'the board shows it on a row of its own');
  });
  check('page: + Add time (a typable person box and a day, then the usual editor on a blank day with one new shift), blank days through dayRaw, and an older server', () => {
    const app = block('ts-app');
    ok(/<button type="button" class="btn primary no-print" id="addHoursBtn" data-act="add-hours" title="Add a shift for someone on a day" hidden>\+ Add time<\/button>/.test(markup), 'the button (2026-11-16: "+ Add time", the primary one on row 1; section 28)');
    ok(/\$\('addHoursBtn'\)\.hidden = !mayAddHours\(\);/.test(appFn('renderControls')) && /function mayAddHours\(\) \{ return editsOn\(\) && mayEdit\('add'\) && !S\.printing && addablePeople\(\)\.length > 0; \}/.test(app), 'shown to whoever may add shifts');
    ok(/case 'add-hours': openAddHours\(el, addOptsOf\(d\)\); break;/.test(app) && /case 'add-next': addHoursNext\(\); break;/.test(app), 'wired');
    ok(/C\.addablePeople\(S\.people, filterViewer\(\), \{ view: activeView\(\), region: S\.region, ny: mayEdit\('ny'\),/.test(appFn('addablePeople')), "the people: the tab's region and view, this sign-in's");
    const pb = appFn('pickBody');
    ok(/<input type="text" class="pick" id="addWho" list="addWhoList" data-pick="who"[^>]*placeholder="Type a name"/.test(pb) && /<datalist id="addWhoList">/.test(pb), 'the person: a typable box with its list');
    ok(/<input type="date" id="addDay" value="\$\{p\.day\}" min="\$\{w\.from\}" max="\$\{w\.to\}">/.test(pb) && /function addWindow\(\) \{ return C\.editWindow\(today\(\)\); \}/.test(app), "the day, in the editable window on the tab region's calendar");
    ok(pb.includes('Someone who already has time that day opens their day as usual. Days from ${C.fmtDay(w.from)} to today.') && /data-act="add-next">Open this day<\/button>/.test(pb) && /role="alert"/.test(pb), 'the hint, the error line and Open this day');
    ok(/\$\('edTitle'\)\.textContent = 'Add time';\s*\$\('edSub'\)\.textContent = 'Pick the person and the day';/.test(appFn('renderEditor')), 'its title (2026-11-16 review: the subtitle no longer says it is only for someone with no time)');
    const an = appFn('addHoursNext');
    ok(an.includes("addSay('Pick the person first.')") && an.includes("addSay('Pick a day from ' + C.fmtDay(w.from) + ' to today.')") && /if \(!canEditRow\(blank\)\) \{ addSay\(noEditMsg\(blank\) \+ '\.'\); return; \}/.test(an), 'its refusals');
    ok(/if \(S\.rows\.has\(blank\.id\)\) \{ openEditor\(blank\.id, back\); return; \}\s*E\.blank = blank;\s*openEditor\(blank\.id, back, \{ addShift: true \}\);/.test(an), 'a day with time opens as usual; a blank one with a new shift');
    ok(/if \(p\.refused\) \{ p\.refused = false;/.test(an), 'a name just refused stops it once (the last pick stays)');
    const po = appFn('pickerOf');
    ok(po.includes(`'No one you can change matches "' + text + '". The last pick stays.'`) && po.includes(`'More than one person matches "' + text + '": type more of the name.'`), "the person box's refusals");
    const oe = appFn('openEditor');
    ok(/const added = opts && opts\.addShift && raw\.blank && mayEdit\('add'\) \? C\.newEntry\('e' \+ \(\+\+E\.seq\)\) : null;/.test(oe) && /if \(added\) \{ edFocus\(added\.key, 'in'\); return; \}/.test(oe), 'one new shift only on a day still blank, its start focused');
    ok(/if \(!dayRaw\(dayId\) \|\| !canEditRow\(dayRaw\(dayId\)\)\)/.test(oe) && /const raw = dayRaw\(dayId\);/.test(oe), 'openEditor reads dayRaw');
    ok(/const raw = dayRaw\(E\.rowId\);/.test(appFn('renderEditor')) && /if \(E\.pick\) \{/.test(appFn('renderEditor')), 'renderEditor (and its pick mode)');
    ok(/const k = E\.rowId, raw0 = dayRaw\(k\);/.test(appFn('saveDayEdits')) && /const raw = dayRaw\(k\);/.test(appFn('saveDayEdits')), 'saveDayEdits');
    ok(/const had = dayRaw\(dayId\);/.test(appFn('refreshDay')) && /if \(r\) S\.rows\.set\(r\.id, C\.normRow\(r\)\); else S\.rows\.delete\(dayId\);/.test(appFn('refreshDay')), 'refreshDay: a blank day stays, a written one wins');
    ok(/return S\.rows\.get\(id\) \|\| \(E\.blank && E\.blank\.id === id \? E\.blank : null\) \|\| C\.pendingBlankRows\(S\.rows, \[\.\.\.S\.edits\.values\(\)\], S\.people, S\.companies\)\.find\(r => r\.id === id\) \|\| null;/.test(appFn('dayRaw')), "dayRaw: the row, the blank day, a waiting add's day");
    for (const f of ['entryHtml', 'onEditorInput', 'edAddBreak', 'edAddMissing', 'carriedHtml']) ok(/dayRaw\(E\.rowId\)/.test(appFn(f)) && !/S\.rows\.get\(E\.rowId\)/.test(appFn(f)), f + ' reads dayRaw');
    ok(/E\.blank = null; E\.pick = null;/.test(appFn('closeEditor')), 'closing forgets them');
    ok(/if \(E\.pick\) \{ closeEditor\(\); return; \}/.test(appFn('requestCloseEditor')) && /if \(E\.pick\) return;/.test(appFn('saveDayEdits')), 'pick mode: nothing to discard, nothing to save');
    ok(/r0 = dayRaw\(k\), bl = r0 && r0\.blank \? r0 : null; closeEditor\(\); if \(bl\) E\.blank = bl;/.test(appFn('edCancelChange')), 'a cancelled add leaves its blank day open');
    ok(/: raw\.blank && op\.action === 'add' && \/No such day\/i\.test\(errText\(error\)\) \? 'Adding hours for someone with no time that day is not switched on yet: add the shift in Gusto\.'/.test(appFn('runEditOp')), 'a server without the SQL file: not switched on yet');
  });

  // ---------- C: typable pick-lists ----------
  check('typable pick-lists: what was typed picks the one entry it names (exactly, in any case, else the one that contains it), or nothing', () => {
    const K = [{ label: 'Paid rest', value: 'rest' }, { label: 'Unpaid meal', value: 'meal' }], L = x => x.label;
    eq(C.pickFrom(K, 'meal', L).item.value, 'meal', 'meal: the one that contains it');
    eq(C.pickFrom(K, 'paid', L), { ok: false, why: 'many' }, 'paid: both contain it');
    eq(C.pickFrom(K, '  PAID REST ', L).item.value, 'rest', 'exact, in any case, spaces around');
    eq([C.pickFrom(K, 'lunch', L), C.pickFrom(K, '   ', L), C.pickFrom(K, null, L)], [{ ok: false, why: 'none' }, { ok: false, why: 'empty' }, { ok: false, why: 'empty' }]);
    eq(C.pickFrom(['Trim', 'Distro/Trim'], 'trim').item, 'Trim', 'one that is exactly it wins over one that contains it');
    eq(C.pickFrom([{ id: 'week', l: ['This week', 'This week'] }, { id: 'period', l: ['This period', 'This pay period'] }], 'pay', x => x.l).item.id, 'period', 'more than one label each');
    eq(C.pickFrom(['Café Trim', 'Bo Trim'], 'cafe').item, 'Café Trim', 'accents aside');
    eq(C.pickFrom(['A', 'a'], 'a'), { ok: false, why: 'many' }, 'two that read the same: refused');
  });
  check("typable pick-lists everywhere (Gianni's rule, 2026-11-13): no <select> left; each list is a text box with its datalist that resolves typed text, refuses the rest, never saves on Enter, and stops Save once after a guess", () => {
    ok(!/<select/i.test(src), 'a <select> is on the page');
    const app = block('ts-app');
    ok(/<input type="text" class="pick" id="deptIn" list="deptList" data-pick="dept" data-ph="All departments" placeholder="All departments"/.test(markup) && /<datalist id="deptList"><\/datalist>/.test(markup), 'department');
    ok(/data-pick="preset"/.test(markup) && /<datalist id="presetList"><\/datalist>/.test(markup), 'date range');
    const eh = appFn('entryHtml');
    ok(/data-ef="bt" data-bi="\$\{j\}" data-pick="bt" list="\$\{'edBt-' \+ en\.key\}"/.test(eh) && /<datalist id="\$\{'edBt-' \+ en\.key\}">\$\{BREAK_KINDS\.map/.test(eh), "a break's type");
    ok(/data-ef="job" data-pick="job" list="\$\{list\}"/.test(appFn('jobField')) && /<datalist id="\$\{list\}">/.test(appFn('jobField')), "a shift's job");
    ok(/id="edNoteShift" list="edNoteShiftList" data-pick="note"/.test(appFn('noteBox')) && /<datalist id="edNoteShiftList">/.test(appFn('noteBox')), "a note's shift");
    ok(/id="addWho" list="addWhoList" data-pick="who"/.test(appFn('pickBody')), 'the person under + Add time');
    ok(app.includes("const BREAK_KINDS = [{ label: 'Paid rest', value: 'rest' }, { label: 'Unpaid meal', value: 'meal' }];"), 'the break types');
    const pc = appFn('pickCommit'), pi = appFn('pickInput');
    ok(/const r = C\.pickFrom\(p\.items, text, x => x\.labels \|\| x\.label\);/.test(pc) && /if \(p\.editor && r\.item\.label !== text\) E\.pickJust = true;/.test(pc), 'typed text: C.pickFrom; a guess marks the form');
    ok(pc.includes(`'Nothing in the list matches "' + q + '", so it stays ' + (old || 'as it was') + '.'`) && pc.includes(`'More than one matches "' + q + '": type more of it.'`), "the refusals' words");
    ok(/const it = p\.items\.find\(x => x\.label === t\.value\);/.test(pi) && /if \(it\.why\) \{ pickRefuse\(t, p, it\.why\); return false; \}/.test(pi), 'a label from the list: used at once (a job that starts later: refused)');
    ok(/function pickRefuse\(t, p, msg\) \{ t\.value = pickLabelOf\(p, p\.cur\);/.test(app) && /if \(p\.editor\) E\.pickJust = true;/.test(appFn('pickRefuse')), 'refused: the old choice comes back');
    ok(/function pickFocus\(t\) \{ t\.dataset\.was = t\.value; t\.placeholder = t\.value \|\| t\.dataset\.ph \|\| t\.placeholder; t\.value = ''; \}/.test(app) && /function pickBlur\(t\) \{ if \(!t\.value\.trim\(\)\) t\.value = t\.dataset\.was \|\| '';/.test(app), 'focus empties the box (the choice as its placeholder); left empty, it comes back');
    const wi = appFn('wire');
    ok(/if \(e\.key === 'Enter' && e\.target\.tagName === 'INPUT'\) e\.preventDefault\(\);/.test(wi) && /if \(e\.key === 'Enter' && e\.target\.dataset && e\.target\.dataset\.pick\) onEditorInput\(\{ target: e\.target, type: 'change' \}\);/.test(wi), 'Enter in a picker resolves it, never saves');
    ok(/box\.addEventListener\('keydown', e => \{ if \(e\.key === 'Enter'\) \{ e\.preventDefault\(\); pickCommit\(box\); \} \}\);/.test(wi) && /addEventListener\('focusin', e => \{ if \(e\.target\.dataset && e\.target\.dataset\.pick\) pickFocus\(e\.target\); \}\);/.test(wi), "the toolbar's too, and focus in the editor");
    const sv = appFn('saveDayEdits');
    ok(/if \(E\.pickJust\) \{ E\.pickJust = false; E\.err = PICK_CHECK;/.test(sv) && sv.indexOf('E.pickJust') < sv.indexOf('C.editPlan(') && app.includes("const PICK_CHECK = 'A box above picked from what you typed (or kept its old choice). Check it, then save again.';"), 'Save stops once after a guess');
    ok(/E\.pickJust = false;/.test(appFn('onEditorInput')), 'typing anywhere else takes the stop away');
    const po = appFn('pickerOf');
    ok(/if \(kind === 'dept'\) return \{ items: \[\{ label: 'All departments', value: '' \}\]\.concat\(deptShown\.map\(d => \(\{ label: d, value: d \}\)\)\), cur: S\.dept, emptyIs: '', set: v => \{ S\.dept = v; render\(\); \}/.test(po), '#deptIn: S.dept, as the old select set it');
    ok(/cur: S\.preset, set: v => choosePreset\(v\)/.test(po) && po.includes(`'No date range matches "' + text + '".'`) && po.includes(`'No department matches "' + text + '".'`), '#presetIn: choosePreset; refusals in a toast');
    ok(/deptShown = depts;/.test(appFn('renderControls')) && /if \(document\.activeElement !== \$\('deptIn'\)\) \$\('deptIn'\)\.value = S\.dept;/.test(appFn('renderControls')), 'kept in step while not being typed in');
    const K = new Function('return ' + app.match(/const BREAK_KINDS = (\[[^\n]*\]);/)[1])();
    eq([C.pickFrom(K, 'meal', x => x.label).item.value, C.pickFrom(K, 'paid', x => x.label).why], ['meal', 'many'], '"meal" picks Unpaid meal; "paid" names both');
    const phone = src.match(new RegExp(PHONE_CSS.replace(/[()]/g, '\\$&') + '\\{([\\s\\S]*?)\\n  \\}\\n'))[1];
    ok(/\.ed-f input\.pick,\.ed-nform \.ed-f input\.pick,\.ed-job \.ed-f input\.pick\{width:100%;min-width:0\}/.test(phone), 'the boxes fit a phone');
  });
}

// 27. the page review of section 26 (2026-11-16): the words next to Save, the department box left on All departments, the
//     + Add time error line under a click, and no Delete link that Save could only refuse
{
  check('review: next to Save, only a Gusto shift with no end is "still clocked in"; a new or added one just has no end yet', () => {
    const nw = Object.assign(C.newEntry('e1'), { inT: '', outT: '' }), ad = Object.assign(C.newEntry('e2'), { kind: 'add', inT: '13:00', outT: '' });
    const gs = Object.assign(C.newEntry('e3'), { kind: 'shift', inT: '16:35', outT: '' });
    const errs = { e1: [{ msg: 'Enter a start time.' }, { msg: 'Enter an end time.' }], e2: [{ msg: 'Enter an end time.' }], e3: [{ msg: 'x' }] };
    eq(C.planErrorSummary([gs, nw, ad], errs, C.TZ).map(x => x.label), ['Shift 1 (4:35 PM - still clocked in)', 'New shift (no start - no end)', 'Added shift (1:00 PM - no end)']);
  });
  check('review: a pick-list box shows what was picked once it is left (All departments, the empty box, no longer brings the old department back)', () => {
    const app = block('ts-app'), line = re => { const m = app.match(re); if (!m) throw new Error('not in the page: ' + re); return m[0]; };
    const S = { dept: 'Trim' }, said = [];
    const P = () => ({ items: [{ label: 'All departments', value: '' }, { label: 'Trim', value: 'Trim' }, { label: 'Deleaf', value: 'Deleaf' }], cur: S.dept, emptyIs: '',
      set: v => { S.dept = v; }, say: m => { if (m) said.push(m); }, words: (why, text) => 'No department matches "' + text + '".' });
    const code = [line(/\n  const pickLabelOf = [^\n]*\n/), ...['pickUse', 'pickInput', 'pickCommit', 'pickRefuse', 'pickSelect', 'pickFocus', 'pickBlur'].map(appFn),
      'return { pickInput, pickCommit, pickFocus, pickBlur };'].join('\n');
    const F = new Function('C', 'E', 'document', 'pickerOf', code)(C, {}, { activeElement: null }, P);
    const box = v => ({ value: v, placeholder: 'All departments', dataset: { ph: 'All departments' } });
    let t = box('Trim'); F.pickFocus(t); t.value = 'all'; F.pickCommit(t); F.pickBlur(t);
    eq([S.dept, t.value, t.placeholder], ['', '', 'All departments'], 'typed "all", then Enter, then left');
    S.dept = 'Trim'; t = box('Trim'); F.pickFocus(t); t.value = 'All departments'; F.pickInput(t); F.pickBlur(t);
    eq([S.dept, t.value], ['', ''], 'picked from the list, then left');
    S.dept = ''; t = box(''); F.pickFocus(t); t.value = 'del'; F.pickCommit(t); F.pickBlur(t);
    eq([S.dept, t.value], ['Deleaf', 'Deleaf'], 'typed part of a department');
    t = box('Deleaf'); F.pickFocus(t); t.value = 'zzz'; F.pickCommit(t); F.pickBlur(t);
    eq([S.dept, t.value, said], ['Deleaf', 'Deleaf', ['No department matches "zzz".']], 'refused: the old choice stays, in the box too');
    t = box('Deleaf'); F.pickFocus(t); F.pickBlur(t);
    eq([S.dept, t.value], ['Deleaf', 'Deleaf'], 'left empty: the choice comes back');
  });
  check('review: under + Add time, a cleared message keeps its room, so Open this day does not move under the click that cleared it', () => {
    const as = appFn('addSay');
    ok(/if \(E\.pick\.err\) \{ el\.textContent = E\.pick\.err; el\.hidden = false; el\.style\.visibility = ''; \}\s*else el\.style\.visibility = 'hidden';/.test(as), 'cleared: invisible, not removed');
    ok(/<div class="inline-err" id="addErr" role="alert"\$\{p\.err \? '' : ' hidden'\}>/.test(appFn('pickBody')), 'drawn afresh with no message: no room taken');
  });
  check('review: the first day of a forgotten clock-out that cannot go as a whole has no Delete link (Save could only refuse it), and its note says to remove it in Gusto', () => {
    const eh = appFn('entryHtml');
    ok(/const splitKeep = !!\(en\.split && en\.split\.fix && !whole\);/.test(eh), 'such a part: a fix offered, no whole delete');
    ok(/<span class="spacer"><\/span>\$\{splitKeep \? '' : h`\$\{canDel \? h`<button type="button" class="linkbtn danger" data-act="ed-del"/.test(eh), 'no link on it');
    ok(eh.includes("${splitKeep ? ' To remove all of this shift (both days), delete it in Gusto.' : ''}</p>"), 'the note says where');
    ok(eh.indexOf('const whole = ') < eh.indexOf('const splitKeep = '), 'after whole is known');
    // which parts those are, in the incident: a sign-in the whole delete is not open to, or the 12:00 AM part still clocked in
    const MID2 = { fix: true, end: false, whole: false }, me2 = { email: 'boss@wizardtrees.com', is_admin: true };
    const RUN = MSH('w-r', '2026-10-06', '16:35:06', '23:59:59'), RUN2 = MSH('w-r', '2026-10-07', '00:00:00', '07:03:00');
    const WN = MROW('2026-10-06', [RUN], [MFLAG('start')]);
    const nb = o => [{ id: 'w-r', in: RUN2.in, out: o === undefined ? RUN2.out : o, date: '2026-10-07', breaks: [] }];
    const keep = (mid, n) => { const en = C.editorEntries(WN, WN, [], me2, { today: '2026-10-08', now: Date.parse('2026-10-08T18:00:00Z'), neighbors: n, midnight: mid })[0]; return !!(en.split && en.split.fix && !en.split.whole); };
    eq([keep(MID2, nb()), keep({ fix: true, end: false, whole: true }, nb(null)), keep({ fix: true, end: false, whole: true }, nb())], [true, true, false]);
  });
}

// 28. + Add time, easier to find (Gianni 2026-11-16: "can we make the add function more visible for her?"): the toolbar's
//     primary button reads "+ Add time" on row 1; a day's header (By Day) and a person's (By Employee) open the same pick mode
//     with that day or that person already in; and a slim bar says when a newer copy of the page is live. Made-up names only.
{
  const app = block('ts-app');
  const H = x => x && typeof x === 'object' && 'html' in x ? x.html : String(x);
  const T = '2026-11-16', W = C.editWindow(T);
  const ADDP = [
    { company: 'filifera', employee_uuid: 'p1', name: 'Test Alpha', department: 'Trim', active: true },
    { company: 'slane', employee_uuid: 'p2', name: 'Test Alpha', department: 'Trim', active: true },   // the same person at a second company
    { company: 'filifera', employee_uuid: 'p3', name: 'Test Charlie', department: 'Trim', active: false },
  ];
  const ADDL = C.addablePeople(ADDP, null, { region: 'CA' });
  const R = (company, uuid, date) => ({ company, employee_uuid: uuid, work_date: date });
  // the page's own header shortcut code, run with stand-ins for who may add, who is listed and which days take a change
  // (canEditRow: by default every day; st.canEdit replaces it)
  const addKit = st => new Function('C', 'h', 'H', 'today', 'mayAddHours', 'addablePeople', 'canEditRow', 'S',
    'let addNow = null;\n' + ['addWindow', 'addDayOk', 'addShortcuts', 'addDayOn', 'addDayBtn', 'addPersonBtn', 'addOptsOf'].map(appFn).join('\n') +
    '\nreturn { addDayOk, addDayBtn: d => H(addDayBtn(d)), addPersonBtn: rs => H(addPersonBtn(rs)), addOptsOf, setNow: v => { addNow = v; }, shortcuts: addShortcuts };')(
    C, C.h, H, () => st.today, () => st.on, () => st.list, r => (st.canEdit ? st.canEdit(r) : true), { get companies() { return st.companies || []; } });
  // openAddHours itself, with stand-ins for the panel: what it puts in the boxes and where the focus goes
  const openKit = st => {
    const els = {}, el = id => els[id] || (els[id] = { id, hidden: true, scrollTop: 7, focus() { st.focus = id; }, querySelector: q => q === '[data-act="add-next"]' ? el('add-next') : null });
    const E = { pick: null, back: null };
    const doc = { activeElement: null, body: { classList: { add() {} } } };
    const open = new Function('C', 'E', '$', 'document', 'today', 'mayAddHours', 'addablePeople', 'hideTip', 'setPop', 'resetNoteBox', 'resetTap', 'renderEditor',
      'let edTok = 0;\n' + ['openAddHours', 'addWindow', 'addDayOk'].map(appFn).join('\n') + '\nreturn openAddHours;')(
      C, E, el, doc, () => st.today, () => st.on, () => st.list, () => {}, () => {}, () => {}, () => {}, () => { st.drawn = (st.drawn || 0) + 1; });
    return { E, els, open: o => { st.focus = ''; open(null, o); return { pick: E.pick && Object.assign({}, E.pick), focus: st.focus, shown: els.editPanel ? !els.editPanel.hidden : false }; } };
  };
  check('+ Add time: the toolbar button reads "+ Add time" and is the page\'s primary button at the end of row 1 beside By Day / By Employee (on phones a full-width line of its own), under the same gate; the editor says Add time; "+ Add hours" is gone', () => {
    const row1 = markup.match(/<div class="controls">\s*<div class="ctl-row">([\s\S]*?)\n {4}<\/div>/);
    ok(row1, 'no first control row');
    const r1 = row1[1], at = r1.indexOf('id="addHoursBtn"');
    ok(at > r1.indexOf('aria-label="View"') && r1.indexOf('aria-label="View"') > 0, 'on row 1, after the By Day / By Employee buttons');
    ok(/<button type="button" class="btn primary no-print" id="addHoursBtn" data-act="add-hours" title="Add a shift for someone on a day" hidden>\+ Add time<\/button>\s*$/.test(r1), 'its words, the primary class, no-print, last on the row');
    const tail = markup.match(/<div class="ctl-tail">([\s\S]*?)\n {6}<\/div>\n {4}<\/div>/);
    ok(tail && !/addHoursBtn/.test(tail[1]) && (markup.match(/id="addHoursBtn"/g) || []).length === 1, 'no longer beside Flagged and More, and only one of it');
    ok(src.includes('.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}'), "the page's own primary button (its accent color)");
    ok(src.includes('  #addHoursBtn{flex:none;margin-left:auto}'), 'laptops: it keeps its size, and sits at the right end when the row wraps');
    const phone = src.match(new RegExp(PHONE_CSS.replace(/[()]/g, '\\$&') + '\\{([\\s\\S]*?)\\n  \\}\\n'))[1];
    ok(phone.includes('#addHoursBtn{order:4;flex:1 1 100%;min-height:44px;font-size:15px}'), 'phones: a full-width line under row 1 (the range box and By Day / By Employee keep their line)');
    ok(/\$\('addHoursBtn'\)\.hidden = !mayAddHours\(\);/.test(appFn('renderControls')) && /function mayAddHours\(\) \{ return editsOn\(\) && mayEdit\('add'\) && !S\.printing && addablePeople\(\)\.length > 0; \}/.test(app), 'the same gate (mayAddHours)');
    ok(/\$\('edTitle'\)\.textContent = 'Add time';/.test(appFn('renderEditor')), 'the panel says Add time');
    ok(!/Add hours/.test(src), '"Add hours" is still on the page');
  });
  check('C.addPick: a By Employee card\'s person as addablePeople lists them, their latest day first (a person at two companies is one card), else none', () => {
    const lab = rs => { const it = C.addPick(ADDL, rs); return it ? it.label : null; };
    eq(lab([R('filifera', 'p1', '2026-11-10')]), 'Test Alpha · Filifera');
    eq([lab([R('slane', 'p2', '2026-11-09'), R('filifera', 'p1', '2026-11-12')]), lab([R('filifera', 'p1', '2026-11-09'), R('slane', 'p2', '2026-11-12')])], ['Test Alpha · Filifera', 'Test Alpha · Slane'], 'the latest day\'s company');
    eq(lab([R('filifera', 'p1', '2026-11-09'), R('filifera', 'p3', '2026-11-12')]), 'Test Alpha · Filifera', 'the latest one not listed (left): another of theirs');
    eq([lab([R('filifera', 'p3', '2026-11-12')]), lab([]), lab(null), C.addPick(null, [R('filifera', 'p1', T)])], [null, null, null, null], 'nobody listed: none');
    eq(lab([{ company: 'filifera', employee_uuid: 1 }]), null, 'by company and Gusto id, as text');
  });
  check('+ Add time in the headers: a By Day header gets one only while adding is allowed and its day is in the window the day box takes (never a day ahead); a By Employee header only for a person addablePeople lists; never a <select>', () => {
    const st = { today: T, on: true, list: ADDL }, k = addKit(st);
    eq(k.addDayBtn(T), '<button type="button" class="linkbtn sadd no-print" data-act="add-hours" data-day="2026-11-16" aria-label="Add time on ' + C.fmtDay(T) + '">+ Add time</button>', 'today');
    ok(k.addDayBtn(W.from).includes('data-day="' + W.from + '"') && k.addDayBtn('2026-11-15').includes('data-day="2026-11-15"'), 'the first day of the last pay period, and a Sunday in between');
    eq([k.addDayBtn(C.addDays(W.from, -1)), k.addDayBtn(C.addDays(T, 1)), k.addDayBtn('2026-12-01'), k.addDayBtn('2026-13-01'), k.addDayBtn('')], ['', '', '', '', ''], 'before the window, ahead of today, not a day: none');
    const p1 = k.addPersonBtn([R('filifera', 'p1', '2026-11-10')]);
    eq(p1, '<button type="button" class="linkbtn sadd no-print" data-act="add-hours" data-co="filifera" data-emp="p1" aria-label="Add time for Test Alpha · Filifera">+ Add time</button>', 'a listed person');
    ok(k.addPersonBtn([R('filifera', 'p1', '2026-11-09'), R('slane', 'p2', '2026-11-12')]).includes('data-co="slane" data-emp="p2"'), 'a two-company card: their latest day\'s company');
    eq([k.addPersonBtn([R('filifera', 'p3', T)]), k.addPersonBtn([R('imperial', 'zz', T)])], ['', ''], 'someone who left, or someone this sign-in cannot change: none');
    st.on = false;
    eq([k.addDayBtn(T), k.addPersonBtn([R('filifera', 'p1', T)])], ['', ''], 'adding not allowed (mayAddHours off, printing included): none');
    st.on = true; k.setNow({ on: false, list: [], reps: [], days: new Map() });
    eq(k.addDayBtn(T), '', "a drawing uses renderContent's one look (addNow)");
    k.setNow(null);
    ok(![k.addDayBtn(T), p1].some(x => /<select/i.test(x)), 'no <select>');
    eq([k.addOptsOf({}), k.addOptsOf({ day: '2026-11-15' }), k.addOptsOf({ co: 'filifera', emp: 'p1' })],
      [{ day: null, who: null }, { day: '2026-11-15', who: null }, { day: null, who: { company: 'filifera', uuid: 'p1' } }], 'the click: the toolbar (neither), a day, a person');
    ok(/case 'add-hours': openAddHours\(el, addOptsOf\(d\)\); break;/.test(app), 'all three through openAddHours (no second flow)');
    ok(appFn('dayView').includes('${statLine(d.totals)}${addDayBtn(d.date)}</div>') && appFn('flatDayView').includes('${d.rows.length ? statLine(d.totals, { short: true }) : \'\'}${addDayBtn(d.date)}</div>'), 'By Day headers on laptops (Everyone and flat)');
    ok(/<\/h3>\$\{addDayBtn\(d\.date\)\}\s*<div class="dstats">/.test(appFn('phoneDayHead')) && src.includes('.dhead .sadd + .dstats{flex-basis:100%}'), "a phone's day header: beside the date, the day's numbers under them");
    ok(appFn('empCard').includes('${statLine(t, { days: true })}${addPersonBtn(e.rows)}</div>') && appFn('personCard').includes('<span class="pc-name">${C.listedName(e, S.displayNames) || \'No name in Gusto\'}</span>${addPersonBtn(e.rows)}<span class="pc-hrs">'), 'By Employee headers on laptops and phones (a phone card: beside the name, 2026-11-16 review)');
    const rc = appFn('renderContent');
    ok(/addNow = addShortcuts\(\);[^\n]*\n\s*try \{/.test(rc) && /\} finally \{ addNow = null; \}/.test(rc), 'one look at who may add per drawing, forgotten after it');
  });
  check('+ Add time from a header opens the same pick mode with the day or the person already in its box; focus goes to the first box still empty', () => {
    const st = { today: T, on: true, list: ADDL }, { open } = openKit(st), k = addKit(st);
    eq(open(k.addOptsOf({})), { pick: { label: '', day: T, err: '' }, focus: 'addWho', shown: true }, 'the toolbar: nobody yet, today');
    eq(open(k.addOptsOf({ day: '2026-11-15' })), { pick: { label: '', day: '2026-11-15', err: '' }, focus: 'addWho', shown: true }, "a day's header: its day; the person box next");
    eq(open({ day: C.addDays(T, 1), who: null }).pick.day, '', 'a day ahead is never put in');
    eq(open(k.addOptsOf({ co: 'filifera', emp: 'p1' })), { pick: { label: 'Test Alpha · Filifera', day: '', err: '' }, focus: 'addDay', shown: true }, "a person's header: them, and the day box ready to pick");
    eq(open({ day: null, who: { company: 'filifera', uuid: 'p3' } }), { pick: { label: '', day: T, err: '' }, focus: 'addWho', shown: true }, 'a person no longer listed: as the toolbar');
    eq(open({ day: '2026-11-15', who: { company: 'slane', uuid: 'p2' } }).focus, 'add-next', 'both in: Open this day');
    const st2 = { today: T, on: false, list: [] }, o2 = openKit(st2);
    eq(o2.open({ day: T, who: null }), { pick: null, focus: '', shown: false }, 'adding not allowed: nothing opens');
    ok(/if \(!mayAddHours\(\)\) return;/.test(appFn('openAddHours')), 'the same gate');
    ok(/data-act="add-next">Open this day<\/button>/.test(appFn('pickBody')) && /if \(p\.refused\) \{ p\.refused = false;/.test(appFn('addHoursNext')), 'then Open this day, as before');
  });
  check('review (2026-11-16): a day header offers + Add time only when Open this day could open it for someone listed (its pay period not closed in Gusto, still in the window at the next run)', () => {
    // the page's own canEditRow, rowPeriod and periodClosed, with a fixed clock
    const gate = (companies, nowIso) => new Function('C', 'S', 'editsOn', 'Date', 'rowRegion', 'mayEdit', ['canEditRow', 'rowPeriod', 'periodClosed'].map(appFn).join('\n') + '\nreturn canEditRow;')(
      C, { companies, people: ADDP }, () => true, { now: () => Date.parse(nowIso) }, r => r.region || C.regionOfCompany(r.company), () => true);
    const P = (key, closed) => ({ key, pay_periods: [{ start: '2026-10-24', end: '2026-11-06', closed, why: closed ? 'processed' : null }, { start: '2026-11-07', end: '2026-11-20', closed: false }] });
    const st = { today: T, on: true, list: ADDL, companies: [P('filifera', true), P('slane', true)] }, k = addKit(st);
    st.canEdit = r => gate(st.companies, '2026-11-16T20:00:00Z')(r);
    eq([k.addDayBtn('2026-11-01'), k.addDayBtn('2026-11-06')], ['', ''], 'Gusto processed the 10/24 to 11/6 payroll at every company listed: none on those days');
    ok(k.addDayBtn('2026-11-07').includes('data-day="2026-11-07"') && k.addDayBtn(T).includes('data-day="' + T + '"'), 'the open period keeps them');
    st.companies = [P('filifera', true), P('slane', false)];
    ok(k.addDayBtn('2026-11-01').includes('data-day="2026-11-01"'), 'one company listed still open: kept (Open this day says who can be added)');
    st.companies = [];
    ok(k.addDayBtn('2026-11-01').includes('data-day="2026-11-01"'), 'nothing known about the periods yet: kept, as the day box');
    // a period's last evening, after the 7 PM run: the next run (Saturday 5 AM) falls in the new period, and the window moves
    const st2 = { today: '2026-11-20', on: true, list: ADDL, companies: [] }, k2 = addKit(st2);
    st2.canEdit = r => gate([], '2026-11-21T04:00:00Z')(r);
    eq([k2.addDayBtn('2026-10-30'), k2.addDayBtn('2026-11-06')], ['', ''], 'days that leave the window before the next run: none');
    ok(k2.addDayBtn('2026-11-07').includes('data-day="2026-11-07"') && k2.addDayBtn('2026-11-20').includes('data-day="2026-11-20"'), 'days still in it at the next run: kept');
    // one look per drawing: each day is asked once, for one person per company
    const asked = [], st3 = { today: T, on: true, list: ADDL, canEdit: r => { asked.push(r.company + ' ' + r.work_date); return r.company === 'slane'; } }, k3 = addKit(st3);
    const a = k3.shortcuts();
    eq(a.reps.map(p => p.company + ' ' + p.employee_uuid), ['filifera p1', 'slane p2'], 'one person per company listed');
    k3.setNow(a);
    k3.addDayBtn('2026-11-15'); k3.addDayBtn('2026-11-15'); k3.addDayBtn(T);
    eq(asked, ['filifera 2026-11-15', 'slane 2026-11-15', 'filifera 2026-11-16', 'slane 2026-11-16'], 'each day once, each company until one can');
    ok(/a\.reps\.some\(p => canEditRow\(C\.blankDay\(p, date, \{ companies: S\.companies \}\)\)\)/.test(appFn('addDayOn')), 'the check Open this day makes (canEditRow on a blank day)');
  });
  check('review (2026-11-16): closing the panel opened from a header\'s + Add time gives the focus back to that header\'s button, even when the board was redrawn meanwhile', () => {
    const btn = (data, o = {}) => ({ dataset: Object.assign({ act: 'add-hours' }, data), id: o.id || '', hidden: !!o.hidden, isConnected: o.connected !== false, shown: o.shown !== false,
      getClientRects() { return this.shown ? [1] : []; }, focus() { st.focused = this; } });
    const st = { focused: null, sadd: [], edit: [] };
    const tool = btn({}, { id: 'addHoursBtn' });
    const els = { editPanel: { hidden: false }, adminPanel: { hidden: true }, addHoursBtn: tool };
    const E = { rowId: '', back: null };
    const doc = { body: { classList: { remove() {} } }, querySelectorAll: q => (q === '.sadd[data-act="add-hours"]' ? st.sadd : q === '[data-act="edit-day"]' ? st.edit : []) };
    const close = new Function('E', '$', 'document', 'resetNoteBox', 'resetTap', 'let edTok = 0;\n' + ['closeEditor', 'addBackTarget', 'rowEditTarget'].map(appFn).join('\n') + '\nreturn closeEditor;')(
      E, id => els[id] || null, doc, () => {}, () => {});
    const run = (back, rowId) => { st.focused = null; E.back = back; E.rowId = rowId || ''; els.editPanel.hidden = false; close(); return st.focused; };
    const oldDay = btn({ day: '2026-11-15' }, { connected: false }), newDay = btn({ day: '2026-11-15' }), otherDay = btn({ day: '2026-11-14' });
    st.sadd = [otherDay, newDay];
    eq(run(oldDay), newDay, "a day's header: the redrawn one for the same day");
    const oldWho = btn({ co: 'filifera', emp: 'p1' }, { connected: false }), newWho = btn({ co: 'filifera', emp: 'p1' }), otherWho = btn({ co: 'slane', emp: 'p1' }), hiddenWho = btn({ co: 'filifera', emp: 'p1' }, { shown: false });
    st.sadd = [otherWho, hiddenWho, newWho];
    eq(run(oldWho, 'filifera:p1:2026-11-15'), newWho, "a person's header (after Open this day too): the redrawn one for the same person, on screen");
    st.sadd = [];
    eq(run(oldDay), tool, 'none drawn now: the toolbar\'s + Add time');
    tool.hidden = true;
    eq(run(oldDay), null, 'and with that hidden too: nowhere (as before)');
    tool.hidden = false;
    eq(run(newDay), newDay, 'still on the page: itself');
    eq(run(tool), tool, "the toolbar's: itself");
    const edit = btn({ act: 'edit-day', k: 'filifera:p1:2026-11-15' }), oldEdit = btn({ act: 'edit-day', k: 'filifera:p1:2026-11-15' }, { connected: false });
    st.edit = [edit];
    eq(run(oldEdit, 'filifera:p1:2026-11-15'), edit, "a day's Edit: the day's new Edit button, as before");
  });
  check('review (2026-11-16): + Add time sits where nothing grows or wraps oddly: beside a phone card\'s name without growing its header, at the right of a wrapped laptop header, 20px from the view buttons, and the range line under row 1 from 920 to 1080px', () => {
    ok(src.includes('  .pc-l1 .sadd{flex:none;min-height:0;padding:8px 0;margin:-8px 0}'), "a phone card: its tap room reaches above and below the name's line instead of growing it");
    ok(!/\.ec-l2[^\n]*addPersonBtn/.test(appFn('personCard')), 'no longer in the stats line, where it wrapped onto a line of its own');
    ok(src.includes('  .emp-head .stats:not(:last-child){flex-grow:1;justify-content:flex-end}') && !src.includes('.emp-head .stats + .sadd{margin-left:0}'), 'a laptop header: the stats take the room before it, so a wrapped one still sits at the right');
    ok(src.includes('  .ctl-row > .seg:has(+ #addHoursBtn:not([hidden])){margin-right:10px}'), '20px from By Day / By Employee');
    const phone = src.match(new RegExp(PHONE_CSS.replace(/[()]/g, '\\$&') + '\\{([\\s\\S]*?)\\n  \\}\\n'))[1];
    ok(phone.includes('.ctl-row > .seg:has(+ #addHoursBtn:not([hidden])){margin-right:0}') && phone.includes('.ctl-row:has(> #addHoursBtn:not([hidden])) > #rangeLbl{order:3}'), 'not on phones, where it has a line of its own and the range line keeps its place');
    ok(/@media \(min-width:920px\) and \(max-width:1079\.98px\)\{\s*\.ctl-row:has\(> #addHoursBtn:not\(\[hidden\]\)\) > #rangeLbl\{order:1;flex-basis:100%\}\s*\}/.test(src), 'from 920 to 1080px the range line goes under row 1, only while + Add time shows');
  });
  check('print and CSV export never show the + Add time buttons', () => {
    ok(/@media print\{[\s\S]*?#top,\.controls,[^{]*\.no-print\{display:none!important\}/.test(src), 'print hides the controls and every .no-print');
    ok(/class="linkbtn sadd no-print"/.test(appFn('addDayBtn')) && /class="linkbtn sadd no-print"/.test(appFn('addPersonBtn')), 'the header ones are no-print');
    ok(/!S\.printing/.test(app.match(/function mayAddHours\(\) \{[^\n]*/)[0]), 'and are not drawn while printing (mayAddHours)');
    const ex = appFn('exportCsv');
    ok(/const rows = shownRows\(baseRows\(\)\);/.test(ex) && /C\.buildCsv\(rows, /.test(ex) && !/querySelector|innerHTML|innerText|textContent|\$\('content'\)/.test(ex), 'the CSV is built from the rows, never from the page');
    ok(!/Add time/.test(C.buildCsv(demo.rows, { flat: false, edits: true })) && !/Add time/.test(C.buildCsv(demo.rows, { flat: true, edits: true })), 'and has no button words');
  });
  check('reload notice: C.reloadDecision (the first check only records; the same tag shows nothing; another one shows the bar; a failed check changes nothing) and C.reloadDue', () => {
    const OK = (etag, lm) => ({ ok: true, etag: etag || '', lastModified: lm || '' });
    const first = C.reloadDecision('', OK('"6afb69d8-9ad3e"', 'Mon, 16 Nov 2026 20:38:48 GMT'));
    eq(first, { seen: 'size 9ad3e', show: false }, 'the first check only records');
    eq(C.reloadDecision(first.seen, OK('W/"6afb69d8-9ad3e"')), { seen: 'size 9ad3e', show: false }, 'the same page (compressed: a weak ETag)');
    eq(C.reloadDecision(first.seen, OK('"6afc0a11-9ad3e"', 'Mon, 16 Nov 2026 21:40:02 GMT')), { seen: 'size 9ad3e', show: false }, 'a push to another app: GitHub Pages re-stamps every file, this one is the same');
    eq(C.reloadDecision(first.seen, OK('"6afc0a11-9b0f2"')), { seen: 'size 9ad3e', show: true }, 'this page changed: the bar');
    for (const bad of [null, undefined, { ok: false, etag: '"6afc0a11-9b0f2"' }, OK('', ''), {}])
      eq(C.reloadDecision(first.seen, bad), { seen: 'size 9ad3e', show: false }, 'failed or no header: nothing (' + J(bad) + ')');
    eq(C.reloadDecision('', null), { seen: '', show: false }, 'a failed first check records nothing');
    eq(C.reloadDecision('', OK('"abc-123"')), { seen: 'size 123', show: false });
    const e1 = C.reloadDecision('', OK('"v1-xyz"'));
    eq([e1, C.reloadDecision(e1.seen, OK('"v1-xyz"')).show, C.reloadDecision(e1.seen, OK('"v2-xyz"')).show], [{ seen: 'etag v1-xyz', show: false }, false, true], 'another ETag form: the whole ETag');
    const m1 = C.reloadDecision('', OK('', 'Mon, 16 Nov 2026 20:38:48 GMT'));
    eq([m1.seen, C.reloadDecision(m1.seen, OK('', 'Mon, 16 Nov 2026 20:38:48 GMT')).show, C.reloadDecision(m1.seen, OK('', 'Tue, 17 Nov 2026 01:00:00 GMT')).show],
      ['modified Mon, 16 Nov 2026 20:38:48 GMT', false, true], 'no ETag: Last-Modified');
    eq([C.reloadDecision(first.seen, OK('', 'Tue, 17 Nov 2026 01:00:00 GMT')).show, C.reloadDecision(m1.seen, OK('"6afc0a11-9b0f2"')).show], [false, false], 'a header of another kind than the first: no bar');
    const now = Date.parse('2026-11-16T21:00:00Z');
    eq([C.reloadDue(0, now, 'start'), C.reloadDue(0, now, 'tick'), C.reloadDue(now - 59000, now, 'visible'), C.reloadDue(now - 60000, now, 'visible'),
      C.reloadDue(now - 9 * 60000, now, 'tick'), C.reloadDue(now - 10 * 60000, now, 'tick'), C.reloadDue(now - 9 * 60000, now, 'start')], [true, true, false, true, false, true, false],
      'at once the first time; shown again: a minute after the last check; on screen: every 10 minutes');
    eq([C.RELOAD_EVERY_MS, C.RELOAD_SHOWN_MS], [600000, 60000]);
  });
  await acheck('reload notice on the page: a HEAD of its own address (no query, nothing cached), never in demo, a failed check waits for the next one, it never reloads by itself; ?demo&updated shows the bar', async () => {
    ok(markup.includes('<header id="top">\n  <span class="sr" id="updateSay" role="status"></span>\n  <div class="banner update no-print" id="updateBar" hidden><span aria-hidden="true">This page was updated. Reload to get the newest version.</span><button type="button" class="btn sm primary" data-act="page-reload">Reload</button></div>\n'),
      'the bar, first in the header, with Reload; its words reach a screen reader through a status line that is always there (2026-11-16 review)');
    ok(/case 'page-reload': reloadPage\(\); break;/.test(app) && /location\.reload\(\);/.test(appFn('reloadPage')), 'Reload reloads only when pressed');
    ok(app.includes("const RL = { seen: '', loaded: '', last: 0, busy: false, shown: false, wait: false, on: false };"), 'its state starts empty');
    for (const f of ['pageHead', 'checkUpdate', 'showUpdateBar', 'watchUpdates', 'seedTag']) ok(!/\.reload\(/.test(appFn(f)), f + ' never reloads the page');
    const wu = appFn('watchUpdates');
    ok(/if \(DEMO\) \{ if \(QS\.has\('updated'\)\) showUpdateBar\('start'\); return; \}\s*RL\.loaded = seedTag\(\);\s*checkUpdate\('start'\);/.test(wu), 'demo: no request; ?demo&updated shows the bar; else the copy loaded, then the first check');
    ok(/if \(RL\.wait\) showUpdateBar\('return'\); else checkUpdate\('visible'\);/.test(wu) && /setInterval\(\(\) => \{ if \(document\.visibilityState === 'visible'\) checkUpdate\('tick'\); \}, 60000\);/.test(wu), 'when shown again, and while on screen');
    ok(/openMissedLink\(\);\s*watchUpdates\(\);\s*\}/.test(appFn('startApp')) && /if \(RL\.on\) return;/.test(wu), 'started once, with the page');
    // the page's own code, with a stand-in fetch, window and document
    const rlDecl = app.match(/ {2}const RL = [^\n]*\n {2}const UPDATE_SAY = [^\n]*\n/)[0];
    const calls = []; let reply = null;
    const fakeFetch = async (url, init) => {
      calls.push({ url, method: init.method, cache: init.cache, signal: init.signal });
      const r = typeof reply === 'function' ? reply(init) : reply;
      if (r instanceof Error) throw r;
      const hd = r.headers || {};
      return { ok: r.ok, status: r.status, headers: { get: n => Object.prototype.hasOwnProperty.call(hd, n.toLowerCase()) ? hd[n.toLowerCase()] : null } };
    };
    // o.y: how far the page is scrolled; o.inView: the bar can be seen once shown (a laptop's sticky header), else it is
    // above the window (a phone scrolled down)
    const kit = (demoOn, o = {}) => {
      const bar = { hidden: true, getBoundingClientRect: () => ({ bottom: o.inView || !win.scrollY ? 55 : -20 }) }, say = { textContent: '' }, toasts = [], scrolls = [];
      const win = { scrollY: o.y || 0, innerWidth: 375, innerHeight: 812, scrollBy(x, y) { scrolls.push(y); this.scrollY += y; } };
      // <main>: 55px lower once the bar is in, until the page is scrolled back
      const anchor = { getBoundingClientRect: () => ({ top: 140 - win.scrollY + (bar.hidden ? 0 : 55) }) };
      const doc = { querySelector: q => (q === 'main' ? anchor : null) };
      const loc = { origin: 'https://example.test', pathname: '/site/timesheets.html', search: '?demo&x=1', reload() { throw new Error('reloaded by itself'); } };
      const k = new Function('C', 'DEMO', 'fetch', 'location', '$', 'measureHeader', 'AbortController', 'setTimeout', 'clearTimeout', 'window', 'document', 'requestAnimationFrame', 'toast',
        rlDecl + ['pageHead', 'checkUpdate', 'showUpdateBar'].map(appFn).join('\n') +
        '\nreturn { RL, checkUpdate, showUpdateBar };')(C, demoOn, fakeFetch, loc, id => (id === 'updateBar' ? bar : id === 'updateSay' ? say : null), () => {}, AbortController, setTimeout, clearTimeout,
        win, doc, f => f(), m => toasts.push(m));
      return Object.assign(k, { bar, say, toasts, scrolls, win, anchor });
    };
    const A = { ok: true, status: 200, headers: { etag: '"6afb69d8-9ad3e"', 'last-modified': 'Mon, 16 Nov 2026 20:38:48 GMT' } };
    const d = kit(true); reply = A;
    await d.checkUpdate('start'); await d.checkUpdate('visible');
    eq([calls.length, d.RL.last, d.bar.hidden], [0, 0, true], 'demo: never asks the server');
    const k = kit(false), back = ms => { k.RL.last -= ms; };
    await k.checkUpdate('start');
    eq(calls.map(c => [c.url, c.method, c.cache]), [['https://example.test/site/timesheets.html', 'HEAD', 'no-store']], 'one HEAD of its own address, without the query, nothing cached');
    eq([k.RL.seen, k.bar.hidden], ['size 9ad3e', true], 'the first check only records');
    await k.checkUpdate('tick'); await k.checkUpdate('visible');
    eq(calls.length, 1, 'not again straight away');
    back(11 * 60000); reply = new TypeError('Failed to fetch');
    await k.checkUpdate('tick');
    eq([calls.length, k.RL.seen, k.RL.busy, k.bar.hidden], [2, 'size 9ad3e', false, true], 'a failed check: nothing changes');
    await k.checkUpdate('visible'); await k.checkUpdate('tick');
    eq(calls.length, 2, 'and it waits for the next one (no loop)');
    back(2 * 60000); reply = { ok: false, status: 503, headers: {} };
    await k.checkUpdate('visible');
    eq([calls.length, k.bar.hidden], [3, true], 'a server error: nothing');
    back(2 * 60000); reply = { ok: true, status: 200, headers: { etag: 'W/"6afc0a11-9ad3e"', 'last-modified': 'Mon, 16 Nov 2026 21:40:02 GMT' } };
    await k.checkUpdate('visible');
    eq([calls.length, k.bar.hidden], [4, true], 'a push to another app: no bar');
    back(2 * 60000); reply = { ok: true, status: 200, headers: { etag: '"6afc0b22-9b0f2"' } };
    await k.checkUpdate('visible');
    eq([calls.length, k.bar.hidden, k.RL.shown, k.RL.wait], [5, true, true, true], 'this page changed, found at the top of the page mid-session: it waits, so nothing moves under a click');
    back(60 * 60000);
    await k.checkUpdate('tick'); await k.checkUpdate('visible');
    eq(calls.length, 5, 'once found, no more checks');
    k.showUpdateBar('return');
    eq([k.bar.hidden, k.RL.wait, k.say.textContent, k.scrolls, k.toasts], [false, false, 'This page was updated. Reload to get the newest version.', [], []], 'back in the tab: the bar, its words for a screen reader, nothing scrolled, no toast');
    // a server that gives HEAD neither header: one GET, nothing cached, stopped once its headers are in
    calls.length = 0;
    const g = kit(false);
    reply = init => init.method === 'HEAD' ? { ok: true, status: 200, headers: {} } : A;
    await g.checkUpdate('start');
    eq([calls.map(c => [c.method, c.cache]), g.RL.seen, calls[1].signal && calls[1].signal.aborted], [[['HEAD', 'no-store'], ['GET', 'no-store']], 'size 9ad3e', true], 'GET only when HEAD lacks both, and it never reads the page');
    // demo with ?demo&updated: the bar, and no request
    const wkit = has => { const bar = { hidden: true }, on = []; const w = new Function('DEMO', 'QS', 'RL', 'showUpdateBar', 'checkUpdate', 'document', 'setInterval', 'window', 'seedTag', appFn('watchUpdates') + '\nreturn watchUpdates;')(
      true, { has: x => x === 'updated' && has }, { on: false }, why => { bar.hidden = false; on.push(why); }, () => { on.push('check'); }, { addEventListener: () => on.push('listen') }, () => on.push('timer'), { addEventListener: () => on.push('listen') }, () => on.push('seed')); w(); return [bar.hidden, on]; };
    eq([wkit(true), wkit(false)], [[false, ['start']], [true, []]], 'demo: ?demo&updated shows the bar; nothing is asked or timed');
  });
  await acheck('reload notice (2026-11-16 review): a tab running a cached older copy is told at the first check, and the bar never moves what is under a finger or the mouse', async () => {
    const OK = etag => ({ ok: true, etag, lastModified: 'Mon, 16 Nov 2026 20:38:48 GMT' });
    eq([C.loadedTag({ transferSize: 0, decodedBodySize: 634174 }), C.loadedTag({ transferSize: 300, decodedBodySize: 634174 }), C.loadedTag({ decodedBodySize: 634174 }),
      C.loadedTag({ transferSize: 0, decodedBodySize: 0 }), C.loadedTag(null), C.loadedTag({ transferSize: 0, decodedBodySize: 12.5 })], ['size 9ad3e', '', '', '', '', ''],
      "the copy loaded: its size when the browser took it from its cache, else nothing (it came from the server, or the browser does not say)");
    eq(C.reloadDecision('', OK('"6afb71d3-9b0f2"'), 'size 9ad3e'), { seen: 'size 9b0f2', show: true }, 'a cached older copy: the first check shows the bar');
    eq(C.reloadDecision('', OK('W/"6afb71d3-9ad3e"'), 'size 9ad3e'), { seen: 'size 9ad3e', show: false }, 'the cached copy is the server\'s: nothing');
    eq(C.reloadDecision('', { ok: true, etag: '', lastModified: 'Mon, 16 Nov 2026 20:38:48 GMT' }, 'size 9ad3e'), { seen: 'modified Mon, 16 Nov 2026 20:38:48 GMT', show: false }, 'a server with no size ETag: the first check only records, as before');
    eq([C.reloadDecision('', null, 'size 9ad3e'), C.reloadDecision('size 9ad3e', OK('"6afb71d3-9b0f2"'), 'size 9ad3e').show], [{ seen: '', show: false }, true], 'a failed first check: the next one still compares with the copy loaded');
    eq(C.reloadDecision('size 9b0f2', OK('"6afb71d3-9b0f2"'), 'size 9ad3e').show, false, 'once recorded, only a newer change shows it (the first check already did)');
    // seedTag: the navigation entry, unless a Reload pressed on the bar brought back a copy of the same size
    const seedKit = (nav, ss) => {
      const mem = {}, sess = Object.assign({}, ss || {});
      const ssApi = { getItem: k => (k in sess ? sess[k] : null), removeItem: k => { delete sess[k]; }, setItem: (k, v) => { sess[k] = String(v); } };
      const perf = { getEntriesByType: t => { if (nav instanceof Error) throw nav; return t === 'navigation' && nav ? [nav] : []; } };
      const store = { get: (k, dflt) => (k in mem ? mem[k] : dflt), set: (k, v) => { mem[k] = String(v); } };
      const f = new Function('C', 'performance', 'sessionStorage', 'store', appFn('seedTag') + '\nreturn seedTag;')(C, perf, ssApi, store);
      return { f, mem, sess };
    };
    const NAV = { transferSize: 0, decodedBodySize: 634174 };
    let sk = seedKit(NAV);
    eq([sk.f(), sk.mem], ['size 9ad3e', {}], 'from the cache: its size');
    eq([seedKit({ transferSize: 812, decodedBodySize: 634174 }).f(), seedKit(null).f(), seedKit(new Error('no timing')).f()], ['', '', ''], 'from the server, no entry, or no timing: nothing');
    sk = seedKit(NAV, { 'ts.reloadFrom': 'size 9ad3e' });
    eq([sk.f(), sk.mem, sk.sess], ['', { sizeOff: '1' }, {}], 'a Reload that brought back the same size: this browser cannot tell, and stops using it');
    eq(sk.f(), '', 'for good, on this browser');
    sk = seedKit(NAV, { 'ts.reloadFrom': 'size 9b0f2' });
    eq([sk.f(), sk.mem, sk.sess], ['size 9ad3e', {}, {}], 'a Reload that brought a new copy: kept');
    const rp = (() => { const sess = {}, out = []; const f = new Function('RL', 'sessionStorage', 'location', appFn('reloadPage') + '\nreturn reloadPage;')(
      { loaded: 'size 9ad3e' }, { setItem: (k, v) => { sess[k] = v; } }, { reload: () => out.push('reload') }); f(); return [sess, out]; })();
    eq(rp, [{ 'ts.reloadFrom': 'size 9ad3e' }, ['reload']], 'Reload remembers the copy it leaves, then reloads');
    // showUpdateBar, with the page's own code (stand-ins for the window and document)
    const rlDecl = app.match(/ {2}const RL = [^\n]*\n {2}const UPDATE_SAY = [^\n]*\n/)[0];
    const show = o => {
      const bar = { hidden: true, getBoundingClientRect: () => ({ bottom: o.inView ? 55 : -20 }) }, say = { textContent: '' }, toasts = [], scrolls = [];
      const win = { scrollY: o.y, innerWidth: 375, innerHeight: 812, scrollBy(x, y) { scrolls.push(y); this.scrollY += y; } };
      // <main>, under the header: the bar's 55px (o.dy: another height) lower once it is in, until the page is scrolled back
      const page = { getBoundingClientRect: () => ({ top: 140 - win.scrollY + (bar.hidden ? 0 : o.dy == null ? 55 : o.dy) }) };
      const f = new Function('$', 'measureHeader', 'window', 'document', 'requestAnimationFrame', 'toast', rlDecl + appFn('showUpdateBar') + '\nreturn { RL, showUpdateBar };')(
        id => (id === 'updateBar' ? bar : id === 'updateSay' ? say : null), () => {}, win, { querySelector: q => (q === 'main' ? page : null) }, cb => cb(), m => toasts.push(m));
      f.showUpdateBar(o.why);
      return { shown: !bar.hidden, wait: f.RL.wait, scrolls, toasts, top: page.getBoundingClientRect().top, said: say.textContent };
    };
    const TOAST = 'This page was updated. Scroll to the top and press Reload to get the newest version.';
    eq(show({ why: 'tick', y: 600 }), { shown: true, wait: false, scrolls: [55], toasts: [TOAST], top: -460, said: 'This page was updated. Reload to get the newest version.' },
      "a phone scrolled down: the view is held (the page stays where it was in the window), and a toast says the bar is at the top");
    eq(show({ why: 'visible', y: 600, inView: true, dy: 45 }), { shown: true, wait: false, scrolls: [45], toasts: [], top: -460, said: 'This page was updated. Reload to get the newest version.' }, 'a laptop scrolled down (the bar in its sticky header): held, no toast');
    eq([show({ why: 'tick', y: 600, inView: true, dy: 0 }).scrolls, show({ why: 'tick', y: 600, inView: true, dy: 0.125 }).scrolls], [[], []], 'nothing moved (the browser held it already), or less than a pixel: nothing scrolled');
    eq([show({ why: 'tick', y: 0 }), show({ why: 'visible', y: 0 })].map(x => [x.shown, x.wait, x.scrolls, x.toasts, x.said]), [[false, true, [], [], ''], [false, true, [], [], '']], 'at the top mid-session: it waits');
    eq(['start', 'return', 'scroll'].map(why => { const x = show({ why, y: 0, inView: true }); return [x.shown, x.wait, x.scrolls, x.toasts]; }), [[true, false, [], []], [true, false, [], []], [true, false, [], []]],
      'at the top: shown at once when the page opens, on the return to the tab, or at the first scroll');
    // watchUpdates: the return to the tab shows a waiting bar at once (else checks), the first scroll shows it too
    const on = { vis: null, scroll: null }, did = [];
    const RLw = { on: false, wait: false, loaded: '' }, docW = { visibilityState: 'visible', addEventListener: (t, f) => { if (t === 'visibilitychange') on.vis = f; } };
    const winW = { scrollY: 0, addEventListener: (t, f, opt) => { if (t === 'scroll') { on.scroll = f; on.passive = opt && opt.passive; } } };
    new Function('DEMO', 'QS', 'RL', 'showUpdateBar', 'checkUpdate', 'document', 'setInterval', 'window', 'seedTag', appFn('watchUpdates') + '\nreturn watchUpdates;')(
      false, { has: () => false }, RLw, why => did.push('show ' + why), why => did.push('check ' + why), docW, () => {}, winW, () => 'size 9ad3e')();
    eq([RLw.loaded, did], ['size 9ad3e', ['check start']], 'the copy loaded, then the first check');
    on.vis(); on.scroll();
    RLw.wait = true; on.scroll(); winW.scrollY = 40; on.scroll(); on.vis();
    docW.visibilityState = 'hidden'; on.vis();
    eq([did, on.passive], [['check start', 'check visible', 'show scroll', 'show return'], true], 'shown again: a check, or a waiting bar at once; a scroll (passive) shows a waiting bar once the page has moved');
  });
}

// ---------------------------------------------------------------------------------------------
// 29. (Gianni 2026-11-21, "yes, give me a way to fix this from the app") a forgotten clock-out on the LAST day of a pay period:
//     Gusto ran it past midnight under one id into the next pay period. The manager gives the first day's part its real end, as
//     within one period; the server keeps the 12:00 AM part as the manager saw it (before.carried, supabase/
//     ts-edit-cross-period-midnight.sql), and the worker reads both pay periods ('midnight-split-cross', held until a supervised
//     run). Made-up people only.
// ---------------------------------------------------------------------------------------------
{
  // Fri Oct 9 ends a pay period (the EDIT_ANCHOR_END grid); 8:15 AM to Gusto's 11:59:59 PM cut, no meal; Sat Oct 10 from 12:00 AM
  const FRI = '2026-10-09', SAT = '2026-10-10', NOW_X = Date.parse('2026-10-10T17:00:00Z'), TODAY_X = SAT;   // Sat 10 AM PDT
  const boss = { email: 'boss@wizardtrees.com', is_admin: true };
  const XF = MSH('x-r', FRI, '08:15:00', '23:59:59'), XFR = MROW(FRI, [XF], [MFLAG('start')]);
  const XSO = MSH('x-r', SAT, '00:00:00', null), XSRO = MROW(SAT, [XSO], []);                 // still clocked in
  const XSC = MSH('x-r', SAT, '00:00:00', '02:05:00'), XSRC = MROW(SAT, [XSC], [MFLAG('cont')]);   // closed at 2:05 AM
  const nbX = (raw, rows) => rows.filter(r => r.work_date === C.addDays(raw.work_date, -1) || r.work_date === C.addDays(raw.work_date, 1))
    .flatMap(r => r.shifts.filter(s => !s.hours_only && s.in).map(s => ({ id: String(s.id), in: s.in, out: s.out || null, date: r.work_date, breaks: s.breaks || [] })));
  const MIDX = { fix: true, end: true, whole: true, cross: true }, MID0 = { fix: true, end: true, whole: true };
  const entX = (raw, rows, mid, o) => C.editorEntries(raw, (o && o.board) || raw, (o && o.edits) || [], boss, { today: TODAY_X, now: NOW_X, neighbors: nbX(raw, rows), midnight: mid });
  const WHY_X = 'Gusto ran this shift past midnight (likely a missed clock-out), and its part on Sat, Oct 10 is in another pay period. Fix its end time in Gusto.';
  // the demo twin of ts_edit_submit on the Friday end fix (o.input over the update, o.list; c: ctx over next = the open Saturday)
  const subX = (row, o, c) => C.submitEdit((o && o.list) || [], row, Object.assign({ shift_id: 'x-r', action: 'update', after: { in: XF.in, out: MT(FRI, '16:45'), breaks: [] }, expect: [] }, (o && o.input) || {}),
    Object.assign({ email: boss.email, now: NOW_X, today: TODAY_X, id: 'xc1', next: XSRO }, c || {}));
  // the server's words, as the demo twin says them (with a full stop): ts_edit_submit in supabase/ts-edit-cross-period-midnight.sql
  const X_MSG = {
    flag: 'Only a shift the sync marked as a likely missed clock-out can have its end fixed here across two pay periods. Fix it in Gusto.',
    long: 'Gusto keeps this shift on more than two days under one id. Change it in Gusto.',
    breaks: d => 'Gusto has a break after midnight on this shift (on ' + d + '), which a new end here would leave outside it. Fix it in Gusto.',
    future: 'You cannot edit a day that has not happened yet.',
    end: d => 'This shift ran past midnight in Gusto: end it before midnight on ' + d + ' here (that fixes both days at once). To end it after midnight, change it in Gusto.',
    busy: d => 'A change of this shift on ' + d + ' is waiting or was just sent to Gusto. Cancel it there, or reload after the next sync, then try again.',
    closed: d => 'The rest of this shift (on ' + d + ') is in a pay period Gusto has closed, so its end cannot be fixed here. Fix it in Gusto.',
    waitFix: d => 'The end of this shift waits to be fixed from ' + d + '. Cancel that change first, or reload after the next sync.',
  };
  const REMOVES_OPEN = 'Removes the 12:00 AM - clocked in part on Sat, Oct 10 (next pay period)';
  check('cross-period end fix: the first day of a forgotten clock-out that ends a pay period takes a new end for a sign-in the page lets send one (midnight.cross), and its op says so', () => {
    const en = entX(XFR, [XFR, XSRO], MIDX)[0];
    eq([en.readonly || null, en.split.role, en.split.samePeriod, en.split.cross, en.split.fix, en.split.whole, en.split.end, en.split.out], [null, 'first', false, true, true, false, false, null]);
    en.outT = '16:45';
    const p = C.editPlan(XFR, en ? [en] : [], {});
    eq([p.errors, p.ops.map(o => [o.type, o.action, o.shift_id, o.after.in, o.after.out, o.cross])], [{}, [['submit', 'update', 'x-r', XF.in, MT(FRI, '16:45'), true]]]);
    // the 12:00 AM part closed (a later tap): the same
    const ec = entX(XFR, [XFR, XSRC], MIDX)[0]; ec.outT = '17:00';
    eq(C.editPlan(XFR, [ec], {}).ops.map(o => o.cross), [true]);
    // without the cross switch (a sign-in it is not open to yet): read-only, in the words of before (F8)
    const ro = entX(XFR, [XFR, XSRO], MID0)[0];
    eq([ro.readonly, ro.split.cross, ro.split.fix, C.splitWhy(ro, C.TZ)], ['split', true, false, WHY_X]);
    ro.outT = '16:45';
    eq(C.editPlan(XFR, [ro], {}).ops, [], 'nothing typed on a read-only part is sent');
    // one period (Tue Oct 6 into Wed Oct 7): no cross, whatever the switch says, and its op is as before
    const TUE = MROW('2026-10-06', [MSH('x-r', '2026-10-06', '08:15:00', '23:59:59')], [MFLAG('start')]), WED = MROW('2026-10-07', [MSH('x-r', '2026-10-07', '00:00:00', '02:05:00')], [MFLAG('cont')]);
    const te = entX(TUE, [TUE, WED], { fix: true, cross: false })[0];
    eq([te.split.samePeriod, te.split.cross, te.split.fix], [true, false, true]);
    te.outT = '16:45';
    eq(C.editPlan(TUE, [te], {}).ops.map(o => [o.action, 'cross' in o]), [['update', false]]);
    eq(entX(TUE, [TUE, WED], { fix: false, cross: true })[0].split.fix, false, 'cross alone never opens a one-period fix');
  });
  check('cross-period end fix: the end left at 11:59 PM, one after midnight, a break after midnight, a delete or a chain over more than two days are refused or read-only, as within one period', () => {
    const one = (rows, mid, f) => { const en = entX(XFR, rows, mid || MIDX)[0]; f(en); return [en, C.editPlan(XFR, [en], {})]; };
    let [en, p] = one([XFR, XSRO], null, e => { e.inT = '08:30'; });
    eq([p.ops, p.errors[en.key].map(x => [x.code, x.msg])], [[], [['split_end', 'Gusto ran this shift past midnight (it goes on as 12:00 AM to now (still clocked in) on Sat, Oct 10, likely a missed clock-out). Give its real end time here: both days are fixed at once, and your other changes go with it.']]], 'the end left as Gusto cut it');
    [en, p] = one([XFR, XSRO], null, e => { e.inT = '10:00'; e.outT = '01:00'; });
    eq(p.errors[en.key].map(x => [x.code, x.msg]), [['split_end', 'This shift ran past midnight in Gusto: end it before midnight on Fri, Oct 9 here (that fixes both days at once). To end it after midnight, change it in Gusto.']], 'an end after midnight');
    const XSB = MROW(SAT, [MSH('x-r', SAT, '00:00:00', '02:05:00', [['01:00', '01:10', 'rest']])], [MFLAG('cont')]);
    [en, p] = one([XFR, XSB], null, e => { e.outT = '16:45'; });
    eq(p.errors[en.key].map(x => x.code), ['split_breaks'], 'a break after midnight');
    [en, p] = one([XFR, XSRO], null, e => { e.del = true; });
    eq(p.errors[en.key].map(x => x.code), ['split_delete'], 'deleting it would take both days: refused, no whole delete across two periods');
    const LONG = MROW(SAT, [MSH('x-r', SAT, '00:00:00', '23:59:59')], [MFLAG('cont')]);
    const le = entX(XFR, [XFR, LONG], MIDX)[0];
    eq([le.readonly, le.split.role, le.split.fix], ['split', 'long', false], 'a chain over more than two days stays read-only');
    // the 12:00 AM part on its own day: carried, no "End it at 11:59 PM" across two periods
    const ce = entX(XSRC, [XFR, XSRC], MIDX)[0];
    eq([ce.readonly, ce.split.role, ce.split.cross, ce.split.end, ce.split.whole], ['carried', 'carried', true, false, false]);
    // a waiting fix put back to what Gusto has goes as a plain update (the main loop's take-back), never as a cross fix
    const r = subX(XFR);
    const board = C.overlayDay(XFR, [r.edit], { today: TODAY_X });
    const pe = entX(XFR, [XFR, XSRO], MIDX, { board, edits: [r.edit] })[0];
    eq([pe.pendingIds, pe.outT], [['xc1'], '16:45']);
    pe.outT = '23:59';
    const pp = C.editPlan(XFR, [pe], {});
    eq(pp.ops.map(o => [o.action, o.expect, 'cross' in o]), [['update', ['xc1'], false]]);
  });
  check("cross-period end fix: the demo twin of ts_edit_submit keeps the 12:00 AM part as the manager saw it, and refuses in the server's words what the server refuses", () => {
    const r = subX(XFR);
    ok(r.ok, r.error);
    eq(r.edit.before, Object.assign(C.shiftSnap(XF), { carried: Object.assign(C.shiftSnap(XSO), { date: SAT }) }), 'before carries the open 12:00 AM part');
    eq([r.edit.action, r.edit.times_status, r.edit.breaks_status, r.edit.before.carried.out, C.isCrossEnd(r.edit), C.isWholeDelete(r.edit)], ['update', 'pending', 'none', null, true, false]);
    eq(C.describeEdit(r.edit, C.TZ), ['End 11:59 PM → 4:45 PM', REMOVES_OPEN]);
    const rc = subX(XFR, {}, { next: XSRC });
    eq([rc.edit.before.carried.out, C.describeEdit(rc.edit, C.TZ)[1]], [XSC.out, 'Removes the 12:00 AM - 2:05 AM part on Sat, Oct 10 (next pay period)']);
    const err = (row, o, c) => subX(row, o, c).error;
    eq(err(MROW(FRI, [XF])), X_MSG.flag, 'no midnight_split flag on the first day');
    eq(err(XFR, {}, { next: MROW(SAT, [MSH('x-r', SAT, '00:00:00', '23:59:59')], [MFLAG('cont')]) }), X_MSG.long, 'more than two days');
    eq(err(XFR, {}, { next: MROW(SAT, [MSH('x-r', SAT, '00:00:00', '02:05:00', [['01:00', '01:10', 'rest']])], [MFLAG('cont')]) }), X_MSG.breaks('Sat Oct 10'), 'a break after midnight');
    // (review 2026-11-21) the flag is per day, not per shift: a 12:00 AM part with a clock-out must look forgotten itself (the
    // server's rule, as for a whole delete: over 14 hours, or back in within 5 minutes, and the day after flagged too)
    const NGT = MROW(FRI, [MSH('x-o', FRI, '00:00:00', '07:03:00'), MSH('x-r', FRI, '22:00:00', '23:59:59')], [MFLAG('cont')]);
    const ngt = (flags, extra) => C.submitEdit([], NGT, { shift_id: 'x-r', action: 'update', after: { in: MT(FRI, '22:00'), out: MT(FRI, '23:30'), breaks: [] }, expect: [] },
      { email: boss.email, now: NOW_X, today: TODAY_X, id: 'xn9', next: MROW(SAT, [MSH('x-r', SAT, '00:00:00', '06:00:00')].concat(extra || []), flags) });
    eq([ngt([]).error, ngt([MFLAG('cont')]).error], [X_MSG.flag, X_MSG.flag], 'day N flagged for another shift, this one real overnight work to 6:00 AM: refused');
    const back = ngt([MFLAG('cont')], [MSH('x-b', SAT, '06:03:00', '09:00:00')]);
    ok(back.ok && back.edit.before.carried.out === MT(SAT, '06:00:00'), back.error || J(back.edit && back.edit.before));
    eq(ngt([], [MSH('x-b', SAT, '06:03:00', '09:00:00')]).error, X_MSG.flag, 'back in within 5 minutes, but the day after not flagged: refused');
    const ne = C.editorEntries(NGT, NGT, [], boss, { today: TODAY_X, now: NOW_X, midnight: MIDX, neighbors: [{ id: 'x-r', in: MT(SAT, '00:00'), out: MT(SAT, '06:00'), date: SAT, breaks: [] }] }).find(x => x.id === 'x-r');
    eq([ne.readonly, ne.split.cross, ne.split.fix], ['split', true, false], 'the editor offers no fix the server refuses');
    // (review 2026-11-21) a waiting fix put back exactly as Gusto has it: a plain update that replaces it (the page's take-back)
    const fx = subX(XFR, {}, { next: XSRC });
    for (const out of [MT(FRI, '23:59'), XF.out]) {
      const pb = subX(XFR, { list: fx.edits, input: { after: { in: XF.in, out, breaks: [] }, expect: ['xc1'] } }, { next: XSRC, id: 'xc2' });
      ok(pb.ok, pb.error);
      eq([pb.edit.times_status, pb.edit.breaks_status, !!pb.edit.before.carried, C.isCrossEnd(pb.edit), pb.edits.find(x => x.id === 'xc1').cancelled_by], ['none', 'none', false, false, 'superseded'], 'put back to ' + out);
    }
    eq(subX(XFR, { input: { after: { in: XF.in, out: MT(FRI, '23:59'), breaks: [] } } }, { next: XSRC }).error, 'Nothing changed: the shift already has these times and breaks.', 'nothing waiting: nothing changed');
    eq(err(XFR, { list: fx.edits, input: { after: { in: XF.in, out: MT(FRI, '23:59'), breaks: [{ start: MT(FRI, '12:00'), end: MT(FRI, '12:30'), kind: 'meal' }] }, expect: ['xc1'] } }, { next: XSRC }),
      X_MSG.end('Fri Oct 9'), 'the end left at 11:59 PM with a break added is no put-back');
    // (review 2026-11-21) while a fix waits on the first day (or was sent since the day after's last sync), nothing else changes that
    // id on the day after: a change, a delete or a note of its 12:00 AM part
    const XSR2 = Object.assign({}, MROW(SAT, [XSC, MSH('x-z', SAT, '03:00:00', '04:00:00')], [MFLAG('cont')]), { synced_at: '2026-10-10T15:00:00Z' });
    const onSat = (list, input) => C.submitEdit(list, XSR2, Object.assign({ shift_id: 'x-r', expect: [] }, input), { email: boss.email, now: NOW_X, today: TODAY_X, id: 'xs1' });
    const fx2 = subX(XFR, {}, { next: XSR2 }), applied = fx2.edits.map(x => Object.assign({}, x, { times_status: 'applied', times_applied_at: '2026-10-10T16:00:00Z' }));
    for (const [list, what] of [[fx2.edits, 'waiting'], [fx2.edits.map(x => Object.assign({}, x, { times_status: 'applying' })), 'being sent'], [applied, 'sent since that day\'s last sync']])
      eq([onSat(list, { action: 'delete', after: null }).error, onSat(list, { action: 'note', after: null, note: 'Left at 2' }).error,
        onSat(list, { action: 'update', after: { in: XSC.in, out: MT(SAT, '01:30'), breaks: [] } }).error], [X_MSG.waitFix('Fri Oct 9'), X_MSG.waitFix('Fri Oct 9'), X_MSG.waitFix('Fri Oct 9')], what);
    ok(onSat(fx2.edits, { shift_id: 'x-z', action: 'delete', after: null }).ok, 'another shift on the day after still takes a change');
    ok(onSat(applied.map(x => Object.assign({}, x, { times_applied_at: '2026-10-10T13:00:00Z' })), { action: 'delete', after: null }).ok, 'sent before that day\'s last sync: taken');
    ok(onSat(C.cancelEdit(fx2.edits, 'xc1', { email: boss.email, is_admin: true, now: NOW_X }).edits, { action: 'delete', after: null }).ok, 'a fix cancelled: taken');
    eq(err(XFR, {}, { today: FRI, now: Date.parse('2026-10-10T06:59:00Z') }), X_MSG.future, 'the day after has not happened yet');
    const wait = MED(XSRC, XSC, { id: 'xw1', times_status: 'pending', after: { in: XSC.in, out: MT(SAT, '01:30'), breaks: [] } });
    eq([err(XFR, { list: [wait] }, { next: XSRC }), err(XFR, { list: [Object.assign({}, wait, { times_status: 'applied', times_applied_at: '2026-10-07T13:00:00Z' })] }, { next: XSRC })],
      [X_MSG.busy('Sat Oct 10'), X_MSG.busy('Sat Oct 10')], 'a change of the 12:00 AM part waiting, or sent since that day\'s last sync');
    ok(subX(XFR, { list: [Object.assign({}, wait, { times_status: 'applied', times_applied_at: '2026-10-07T11:00:00Z' })] }, { next: XSRC }).ok, 'one in Gusto before that sync');
    ok(subX(XFR, { list: [MED(XSRC, XSC, { id: 'xn1', action: 'note', after: null, note: 'Left at 2', breaks_status: 'pending' })] }, { next: XSRC }).ok, 'a waiting note there does not stop it');
    eq(err(XFR, {}, { closedOn: r2 => r2.work_date === SAT }), X_MSG.closed('Sat Oct 10'), 'the next pay period closed in Gusto');
    eq(err(XFR, { input: { after: { in: MT(FRI, '09:00'), out: MT(FRI, '23:59'), breaks: [] } } }), X_MSG.end('Fri Oct 9'), 'an end left at 11:59 PM, the start moved (the same times are a put-back, below)');
    eq(err(XFR, { input: { after: { in: MT(FRI, '10:00'), out: MT(SAT, '01:00'), breaks: [] } } }), X_MSG.end('Fri Oct 9'), 'an end after midnight');
    ok(subX(XFR, { input: { after: { in: XF.in, out: MT(FRI, '23:58'), breaks: [] } } }).ok, '11:58 PM is taken');
    // not this fix: stored exactly as before, with no carried part
    const plain = (row, o, c) => { const x = subX(row, o, c); ok(x.ok, x.error); return [!!x.edit.before.carried, C.isCrossEnd(x.edit)]; };
    eq(plain(XFR, {}, { next: null }), [false, false], 'the day after not loaded (no such row)');
    eq(plain(XFR, {}, { next: MROW(SAT, [MSH('x-other', SAT, '00:00:00', null)]) }), [false, false], 'another id after midnight');
    eq(plain(XFR, {}, { canView: () => false }), [false, false], 'a day after this sign-in cannot see: nothing about it is told');
    eq(plain(MROW(FRI, [MSH('x-r', FRI, '08:15:00', '23:58:59')], [MFLAG('start')])), [false, false], 'a first part that ends 11:58:59 PM');
    const TUE = MROW('2026-10-06', [MSH('x-r', '2026-10-06', '08:15:00', '23:59:59')], [MFLAG('start')]);
    eq(plain(TUE, { input: { after: { in: MT('2026-10-06', '08:15'), out: MT('2026-10-06', '16:45'), breaks: [] } } }, { next: MROW('2026-10-07', [MSH('x-r', '2026-10-07', '00:00:00', '02:05:00')]) }), [false, false], 'within one pay period (as before)');
    const del = subX(XFR, { input: { action: 'delete', after: null } });
    ok(del.ok && !del.edit.before.carried && !C.isWholeDelete(del.edit), 'a plain delete keeps no carried part (on a delete it would mean a whole one)');
    for (const m of Object.values(X_MSG).map(x => typeof x === 'function' ? x('Sat Oct 10') : x).concat([REMOVES_OPEN])) ok(!/[–—]/.test(m), 'no en or em dash: ' + m);
  });
  check('cross-period end fix: isCrossEnd reads a stored one by its shape (an update with an end and before.carried), never a delete or a start alone', () => {
    const e = subX(XFR).edit;
    eq([C.isCrossEnd(e), C.isCrossEnd(Object.assign({}, e, { action: 'delete', after: null })), C.isCrossEnd(Object.assign({}, e, { after: Object.assign({}, e.after, { out: null }) })),
      C.isCrossEnd(Object.assign({}, e, { before: C.shiftSnap(XF) })), C.isCrossEnd(Object.assign({}, e, { before: Object.assign({}, e.before, { carried: Object.assign({}, e.before.carried, { date: 'Sat' }) }) })), C.isCrossEnd(null)],
      [true, false, false, false, false, false]);
  });
  // The page's own rule for a fix the worker holds (its C.setCrossHeld call), run as written
  function crossHeldRule(proven) {
    const m = block('ts-app').match(/C\.setCrossHeld\((e => \{[\s\S]*?\})\);\n/);
    if (!m) throw new Error('no C.setCrossHeld in ts-app');
    return new Function('EDIT_PROVEN', 'dayRaw', 'rowRegion', 'return ' + m[1] + ';')(proven, () => null, r => r.region || C.regionOfCompany(r.company));
  }
  check('cross-period end fix: held until a supervised run in its region, it says so, is never Late, and Save says it waits', () => {
    const e = subX(XFR).edit, other = ED({ id: 'o1', times_status: 'pending' });
    C.setCrossHeld(() => true);
    try {
      eq(C.editPartLines(e, C.TZ, NOW_X), ['Start and end: waits for the first run of this kind Gianni watches']);
      eq([C.editLate(e, '2026-10-14T20:00:00Z'), C.crossIsHeld(e), C.crossIsHeld(other)], [false, true, false], 'never Late; only the cross fix waits for that run');
      eq(C.saveMessage([{ op: { type: 'submit' }, edit: e }], 'at noon today'), 'Saved. Fixing a shift that ran into the next pay period waits for the first run Gianni watches, then goes to Gusto.');
      eq(C.saveMessage([{ op: { type: 'submit' }, edit: e }, { op: { type: 'submit' }, edit: other }], 'at noon today'),
        'Saved. It goes to Gusto at noon today and shows as Pending until then. Fixing the shift that ran into the next pay period waits for the first run Gianni watches.');
      eq(C.crossIsHeld(Object.assign({}, e, { times_status: 'applied' })), false, 'once in Gusto: not held');
    } finally { C.setCrossHeld(null); }
    eq([C.crossIsHeld(e), C.saveMessage([{ op: { type: 'submit' }, edit: e }], 'at noon today')], [false, 'Saved. It goes to Gusto at noon today and shows as Pending until then.'], "without the page's rule: not held");
    // the page's rule: held in California until CA:midnight-split-cross, in New York until NY:midnight-split-cross; no other switch opens it
    const held = proven => { const f = crossHeldRule(proven); return [e, Object.assign({}, e, { region: 'NY', company: 'wtny' })].map(f); };
    // (review 2026-11-21) each region on its own switch: New York may be proven first (this case's supervised run is New York's)
    eq([held({ midnightCross: false, nyMidnightCross: false, midnight: true, nyMidnight: true, midnightDelete: true, nyMidnightDelete: true }),
      held({ midnightCross: true, nyMidnightCross: false }), held({ midnightCross: false, nyMidnightCross: true }), held({ midnightCross: true, nyMidnightCross: true })],
      [[true, true], [false, true], [true, false], [false, false]]);
  });
  check('page: the cross switch and who gets it (EDIT_PROVEN.midnightCross / .nyMidnightCross, 2026-11-21), the editor, Open <day before>, Save\'s last look and an older server', () => {
    const app = block('ts-app');
    const ep = new Function('return ' + app.match(/const EDIT_PROVEN = (\{[\s\S]*?\});/)[1])();
    eq([ep.midnightCross, ep.nyMidnightCross], [false, true], 'California held until a supervised run; New York proven 2026-11-21');
    ok(/midnightDelete: false, nyMidnightDelete: false,\n[^\n]*2026-11-21[^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*midnightCross: false, nyMidnightCross: true,/.test(app), 'right after the whole delete\'s switches, with a dated comment');
    ok(/function mayCross\(r\) \{ return mayMidnight\(r\) && mayEdit\(rowRegion\(r\) === 'NY' \? 'nyMidnightCross' : 'midnightCross'\); \}/.test(app), 'mayCross: the first-day fix\'s rule and its own switch, one per region (review 2026-11-21)');
    eq([(app.match(/'midnightCross'/g) || []).length, (app.match(/'nyMidnightCross'/g) || []).length], [1, 1], 'every gate goes through mayCross');
    ok(/\$\{en\.split\.cross \? ', in the next pay period' : ''\}\. Set its real end time here: both days are fixed at once\./.test(appFn('entryHtml')), 'the editor says the rest is in the next pay period');
    const sv = appFn('saveDayEdits');
    ok(/if \(op\.cross && !\(res\.edit && res\.edit\.before && res\.edit\.before\.carried\)\) \{\s*if \(res\.edit && res\.edit\.id\) await runEditOp\(raw, \{ type: 'cancel', key: op\.key, id: res\.edit\.id \}, ''\);\s*failed\.add\(op\.key\); undone = true; if \(en\) en\.err = CROSS_OFF;/.test(sv),
      'a server older than the SQL file: taken back at once, and said plainly');
    ok(sv.indexOf('await refreshDay(k)') < sv.indexOf('readNextDay(raw)') && sv.indexOf('readNextDay(raw)') < sv.indexOf('runEditOp('), 'the day after read again before anything is sent');
    ok(app.includes("const CROSS_OFF = 'Fixing a shift that ran into the next pay period is not switched on yet: fix its end time in Gusto.';"), 'its words');
    ok(/closedOn: r => periodClosed\(r\)/.test(appFn('runEditOp')), 'demo: whether the next pay period is closed');
    const st = appFn('edSaveTap');
    ok(/if \(!res\.error && x\.op\.cross && !\(res\.edit && res\.edit\.before && res\.edit\.before\.carried\)\) \{/.test(st) && /return stop\(CROSS_OFF\);/.test(st), 'the clock-in tap fix takes one back too, before the start goes');
  });
  // the page's carried-part box with stand-ins (Open <day before> across two pay periods only for a sign-in mayCross lets fix it)
  const carriedPage = may => new Function('C', 'h', 'E', 'S', 'dayRaw', 'mayCross', 'mayMidnight', 'canEditRow', 'mayWhole', 'tapOffered', 'tapHtml',
    appFn('carriedText') + appFn('carriedHtml') + '\nreturn carriedHtml;')(C, C.h, { rowId: XSRC.id, busy: false, tap: null }, { rows: new Map([[XFR.id, XFR], [XSRC.id, XSRC]]), edits: new Map() },
      id => (id === XSRC.id ? XSRC : null), () => may, () => true, () => true, () => true, () => false, () => '');
  check('page: the 12:00 AM part on the next pay period\'s first day opens the day before for whoever may fix it, never offers Delete the whole shift there, and else says to fix it in Gusto', () => {
    const en = entX(XSRC, [XFR, XSRC], MIDX)[0];
    const yes = String(carriedPage(true)(en, 'Shift 1', '', '12:00 AM - 2:05 AM'));
    ok(/data-act="ed-open-day" data-k="filifera:m1:2026-10-09"[^>]*>Open Fri, Oct 9<\/button>/.test(yes) && yes.includes('Fix its end on Fri, Oct 9: a new end there fixes both days at once.') && !/Delete the whole shift/.test(yes), yes);
    const no = String(carriedPage(false)(en, 'Shift 1', '', '12:00 AM - 2:05 AM'));
    ok(!/ed-open-day/.test(no) && no.includes('Fix its end time in Gusto (Fri, Oct 9 is in another pay period).'), no);
  });
  // (review 2026-11-21) the page's own gates, run as written (no stand-ins): on the first day of the loaded window the day before
  // is known to the editor (its neighbours) but not loaded in S.rows, so prevRow is null, and nothing may read its region
  const carriedReal = (who, rows) => {
    const app = block('ts-app'), m = app.match(/\n  const rowRegion = [^\n]*\n/);
    if (!m) throw new Error('no rowRegion in ts-app');
    const EP = new Function('return ' + app.match(/const EDIT_PROVEN = (\{[\s\S]*?\});/)[1])();
    const code = [m[0], appFn('mayEdit'), appFn('mayMidnight'), appFn('mayWhole'), appFn('mayCross'), appFn('carriedText'), appFn('carriedHtml'), 'return carriedHtml;'].join('\n');
    return new Function('C', 'h', 'E', 'S', 'dayRaw', 'actor', 'EDIT_PROVEN', 'canEditRow', 'tapOffered', 'tapHtml', code)(C, C.h, { rowId: XSRC.id, busy: false, tap: null },
      { rows: new Map(rows.map(r => [r.id, r])), edits: new Map() }, id => (id === XSRC.id ? XSRC : null), () => who, EP, () => true, () => false, () => '');
  };
  check("page: the 12:00 AM part on the loaded window's first day, the day before not loaded, still draws for every sign-in, with no Open button (the real mayCross, mayMidnight and rowRegion)", () => {
    const en = entX(XSRC, [XFR, XSRC], MIDX)[0];
    for (const who of [{ email: 'lead@wizardtrees.com', is_admin: false }, boss]) {
      const out = String(carriedReal(who, [XSRC])(en, 'Shift 1', '', '12:00 AM - 2:05 AM'));
      ok(!/ed-open-day/.test(out) && out.includes('Fix its end time in Gusto (Fri, Oct 9 is in another pay period).'), (who.is_admin ? 'admin: ' : 'manager: ') + out);
    }
    // with the day before loaded: an admin gets Open Fri, Oct 9; a manager (the switch off) does not
    const yes = String(carriedReal(boss, [XFR, XSRC])(en, 'Shift 1', '', '12:00 AM - 2:05 AM')), no = String(carriedReal({ email: 'lead@wizardtrees.com', is_admin: false }, [XFR, XSRC])(en, 'Shift 1', '', '12:00 AM - 2:05 AM'));
    eq([/>Open Fri, Oct 9<\/button>/.test(yes), /ed-open-day/.test(no)], [true, false]);
  });
  // the clock-in tap across two pay periods: Fri Oct 9 left open, the Sat Oct 10 7:46 AM clock-in tap closed it, then a clock-in
  const XC6 = MSH('x-r', SAT, '00:00:00', '07:46:12'), XN6 = MSH('x-n', SAT, '08:02:38', null);
  const XT6 = MROW(SAT, [XC6, XN6], [MFLAG('cont')]);
  const tapCtx = o => Object.assign({ day: { raw: XT6, board: XT6, edits: [], neighbors: nbX(XT6, [XFR, XT6]) }, prev: { raw: XFR, board: XFR, edits: [], neighbors: nbX(XFR, [XFR, XT6]), around: [] },
    who: boss, now: NOW_X, endT: '16:45', fix: true }, o || {});
  check('clock-in tap across two pay periods: offered with the cross switch (the end then carries the 12:00 AM part), else it says to fix the end in Gusto', () => {
    const tap = C.clockInTap(XT6, nbX(XT6, [XFR, XT6]), { today: TODAY_X });
    ok(tap && !tap.samePeriod && tap.date === FRI && tap.running, 'spotted, across two pay periods');
    eq(C.clockInTapPlan(tapCtx()).error, WHY_X, 'without cross');
    const plan = C.clockInTapPlan(tapCtx({ cross: true }));
    ok(!plan.error, plan.error);
    eq([plan.wait, plan.ops.map(x => [x.day, x.op.action, x.op.shift_id, x.op.after.out, !!x.op.cross])], ['running', [['prev', 'update', 'x-r', MT(FRI, '16:45'), true], ['day', 'update', 'x-n', null, false]]]);
    const r = C.submitEdit([], XFR, { shift_id: 'x-r', action: 'update', after: plan.ops[0].op.after, expect: [] }, { email: boss.email, now: NOW_X, today: TODAY_X, next: XT6 });
    ok(r.ok, r.error);
    eq(r.edit.before.carried, Object.assign(C.shiftSnap(XC6), { date: SAT }), 'the part the tap closed, as the manager saw it');
    eq(C.tapSavedText(plan, { tz: C.TZ, when: 'at noon today', endWhen: 'after the first run of this kind Gianni watches', name: 'Test Midnight' }),
      'Saved. Fri, Oct 9 ends at 4:45 PM, going to Gusto after the first run of this kind Gianni watches. The start moves to 7:46 AM after they clock out.', 'the end waits for its run, the start for the clock-out');
  });
  // the page's own tap form code with stand-ins (as section 25's tapPage), to Save through runEditOp
  {
    const FIXED = NOW_X;
    class FD extends Date { constructor(...a) { super(...(a.length ? a : [FIXED])); } static now() { return FIXED; } }
    const tapPageX = o => {
      const app = block('ts-app'), line = re => { const m = app.match(re); if (!m) throw new Error('not in the page: ' + re); return m[0]; };
      const code = [line(/\n  let tapIdx = new Map\(\);[^\n]*\n/), line(/\n  const minHhmm = [^\n]*\n/), line(/\n  const CROSS_OFF = [^\n]*\n/), appFn('mayMidnight'), appFn('mayCross'),
        ...['tapOfRaw', 'tapPrev', 'tapEdits', 'mayTap', 'tapOffered', 'resetTap', 'tapFocus', 'openTapForm', 'tapHtml', 'tapPlanNow', 'edSaveTap'].map(appFn),
        'return { openTapForm, edSaveTap, tapOffered, mayTap };'].join('\n');
      const env = { C, h: C.h, S: o.S, E: o.E, DEMO: true, Date: FD, mayEdit: w => w !== 'midnightCross' || o.cross !== false, canEditRow: () => true, rowRegion: r => r.region || C.regionOfCompany(r.company),
        editsFor: id => o.list().filter(e => e.day_id === id), refreshDay: async () => ({ ok: true }),
        boardRow: r => C.overlayDay(r, o.list().filter(e => e.day_id === r.id), { today: TODAY_X }), rawNeighbors: r => nbX(r, [...o.S.rows.values()]), neighborShifts: () => [],
        actor: () => boss, rowToday: () => TODAY_X, NOTE_FIRST: 'Save the note first.', $: () => null,
        runEditOp: async (raw, op, note) => {
          if (op.type === 'cancel') { const c = C.cancelEdit(o.list(), op.id, { email: boss.email, is_admin: true, now: NOW_X }); if (!c.ok) return { error: c.error }; o.set(c.edits); o.sent.push({ cancel: op.id }); return { edit: c.edit }; }
          const r = C.submitEdit(o.list(), raw, { shift_id: op.shift_id, action: op.action, after: op.after, note, expect: op.expect }, { email: boss.email, now: NOW_X, today: TODAY_X, id: 'tx-' + (o.sent.length + 1),
            next: op.cross ? o.S.rows.get(C.nextDayId(raw)) : null });
          if (!r.ok) return { error: r.error };
          // an older server keeps no carried part
          const edit = o.old && r.edit.before && r.edit.before.carried ? Object.assign({}, r.edit, { before: C.shiftSnap(XF) }) : r.edit;
          o.set(r.edits.map(x => x.id === edit.id ? edit : x)); o.sent.push({ day: raw.id, edit });
          return { edit };
        },
        fetchEdits: async () => true, render: () => {}, renderEditor: () => {}, closeEditor: () => { o.closed.n++; }, toast: m => o.toasts.push(m) };
      return new Function(...Object.keys(env), code)(...Object.values(env));
    };
    const envX = extra => {
      let list = [];
      const o = Object.assign({ S: { rows: new Map([[XFR.id, XFR], [XT6.id, XT6]]) }, list: () => list, set: l => { list = l; }, sent: [], toasts: [], closed: { n: 0 } }, extra || {});
      o.E = { rowId: XT6.id, entries: [], note: '', busy: false, loading: false, noteBusy: false, noteOpen: false, noteText: '', stamp: C.dayStamp(XT6, []),
        tap: C.clockInTap(XT6, nbX(XT6, [XFR, XT6]), { today: TODAY_X }), tapOpen: false, tapEnd: '', tapFrom: '', tapErr: '', tapBusy: false, tapStamp: '' };
      return Object.assign(o, { P: tapPageX(o) });
    };
    await acheck('clock-in tap across two pay periods through the page: offered only with the cross switch, held words in the toast, and an older server\'s plain update taken back before the start goes', async () => {
      const off = envX({ cross: false });
      eq([off.P.tapOffered(XT6), off.P.mayTap(XT6, off.E.tap)], [false, false], 'a sign-in the cross fix is not open to: no form');
      C.setCrossHeld(() => true);
      try {
        const on = envX();
        ok(on.P.tapOffered(XT6), 'offered');
        on.P.openTapForm(XT6); on.E.tapEnd = '16:45';
        await on.P.edSaveTap();
        eq([on.E.tapErr, on.sent.map(x => [x.day, x.edit.shift_id, !!x.edit.before.carried])], ['', [[XFR.id, 'x-r', true], [XT6.id, 'x-n', false]]]);
        eq(on.toasts, ['Saved. Fri, Oct 9 ends at 4:45 PM, going to Gusto after the first run of this kind Gianni watches. The start moves to 7:46 AM after they clock out.']);
        const old = envX({ old: true });
        old.P.openTapForm(XT6); old.E.tapEnd = '16:45';
        await old.P.edSaveTap();
        eq([old.E.tapErr, old.sent.map(x => x.cancel ? 'cancel ' + x.cancel : x.edit.shift_id), old.closed.n],
          ['Fixing a shift that ran into the next pay period is not switched on yet: fix its end time in Gusto.', ['x-r', 'cancel tx-1'], 0], 'taken back at once; the start never went');
      } finally { C.setCrossHeld(null); }
    });
  }
  check("demo (made-up): Mulberry Fiddlesticks' forgotten clock-out on the previous pay period's last day runs into the current one, open when that day is today, and is fixed from the editor as an admin", () => {
    const me = { email: 'demo.owner@wizardtrees.com', is_admin: true };
    let builds = 0, open = 0;
    for (let i = 0; i < 14 * 24; i += 13) {
      const t = Date.parse(NOW) + i * 3600000, d = D.build(t), today = d.todays.NY, at = ' (opened ' + new Date(t).toISOString() + ')';
      const rows = d.rows.filter(r => r.employee_name === 'Mulberry Fiddlesticks').map(r => C.normRow(r));
      const N = C.addDays(C.payPeriodFor(today, C.EDIT_ANCHOR_END).from, -1);
      const fri = rows.find(r => r.work_date === N), sat = rows.find(r => r.work_date === C.addDays(N, 1));
      ok(fri && sat && fri.flags.some(f => f.code === 'midnight_split'), 'the first day flagged' + at);
      eq([C.fmtTime(fri.shifts[0].in, C.rowTz(fri)), fri.shifts[0].out.slice(11, 19), String(sat.shifts[0].id), sat.shifts[0].in.slice(11, 19)], ['8:15 AM', '23:59:59', String(fri.shifts[0].id), '00:00:00'], 'one Gusto id' + at);
      eq(sat.shifts[0].out ? sat.shifts[0].out.slice(11, 16) : null, sat.work_date === today ? null : '02:05', 'still clocked in when that day is today' + at);
      if (!sat.shifts[0].out) open++;
      const nb = nbX(fri, rows);
      const en = C.editorEntries(fri, fri, [], me, { today, now: t, neighbors: nb, midnight: MIDX })[0];
      eq([en.readonly || null, en.split.cross, en.split.fix], [null, true, true], 'an admin may fix it' + at);
      const ro = C.editorEntries(fri, fri, [], { email: 'ny.lead@wizardtrees.com', is_admin: false }, { today, now: t, neighbors: nb, midnight: { fix: false, end: false, whole: false, cross: false } })[0];
      eq([ro.readonly, C.splitWhy(ro, C.rowTz(fri))], ['split', 'Gusto ran this shift past midnight (likely a missed clock-out), and its part on ' + C.fmtDay(sat.work_date) + ' is in another pay period. Fix its end time in Gusto.'], 'a plain manager reads why' + at);
      en.outT = '16:45';
      const p = C.editPlan(fri, [en], {});
      eq([p.errors, p.ops.map(o => o.cross)], [{}, [true]], at);
      const r = C.submitEdit(d.edits, fri, { shift_id: p.ops[0].shift_id, action: 'update', after: p.ops[0].after, expect: p.ops[0].expect }, { email: me.email, now: t, today, next: sat });
      ok(r.ok, r.error + at);
      eq([r.edit.before.carried.date, r.edit.before.carried.out], [sat.work_date, sat.shifts[0].out || null], at);
      ok(!d.edits.some(e => e.day_id === fri.id || e.day_id === sat.id), 'no other demo change on these days' + at);
      builds++;
    }
    eq(builds, 26);
    ok(open > 0, 'some builds open it on the day its 12:00 AM part is still clocked in');
    ok(D.NAMES.includes('Mulberry Fiddlesticks'), 'a made-up name');
  });
  // its twins: the worker's isCrossEnd and kind (~/gusto-sync/ts-edit-plan.mjs), the daily list's words (ts-edit-mail.mjs), the SQL file
  {
    const dir = process.env.TS_GUSTO_SYNC_DIR || path.join(os.homedir(), 'gusto-sync'), where = dir.replace(os.homedir(), '~');
    let plan = null, mail = null;
    try { const f = path.join(dir, 'ts-edit-plan.mjs'); plan = fs.existsSync(f) ? await import(pathToFileURL(f).href) : null; } catch (e) { plan = null; }
    try { const f = path.join(dir, 'ts-edit-mail.mjs'); mail = fs.existsSync(f) ? await import(pathToFileURL(f).href) : null; } catch (e) { mail = null; }
    const KIND = 'midnight-split-cross';
    check('the worker knows the cross-period fix the way the page does: isCrossEnd, its kind and its words, and holds it in the same regions (where ' + where + ' has it)', () => {
      if (!plan || typeof plan.isCrossEnd !== 'function' || !plan.WRITE_KINDS || !(KIND in plan.WRITE_KINDS)) { console.log('          (skipped: the worker in ' + where + ' does not know ' + KIND + ' yet)'); return true; }
      const e = subX(XFR).edit, samples = [e, Object.assign({}, e, { action: 'delete', after: null }), Object.assign({}, e, { after: Object.assign({}, e.after, { out: null }) }), Object.assign({}, e, { before: C.shiftSnap(XF) }), null];
      eq(samples.map(x => plan.isCrossEnd(x)), samples.map(x => C.isCrossEnd(x)), 'isCrossEnd twins');
      eq(plan.WRITE_KINDS[KIND], 'a shift that ran past midnight into the next pay period given its end on the first day (a missed clock-out fixed)');
      if (typeof plan.heldKinds !== 'function' || typeof plan.provenSet !== 'function') return true;
      eq(plan.provenSet(null).has ? [...plan.provenSet(null)].filter(k => /cross/.test(k)) : [], [], 'nothing proven by default');
      // (review 2026-11-21) each region apart, in either order: the page's rule follows the worker's
      for (const [ca, ny] of [[false, false], [true, false], [false, true], [true, true]]) {
        const proven = plan.provenSet({ proven: [ca ? 'CA:' + KIND : null, ny ? 'NY:' + KIND : null, 'CA:midnight-split', 'NY:midnight-split', 'CA:delete-split', 'NY:delete-split'].filter(Boolean).map(kind => ({ kind })) });
        const rule = crossHeldRule({ midnightCross: ca, nyMidnightCross: ny });
        for (const x of [e, Object.assign({}, e, { region: 'NY', company: 'wtny' })])
          eq(rule(x), plan.heldKinds({ kind: 'edit', writeKinds: [KIND] }, x.region, proven).length > 0, x.region + ' with CA ' + ca + ', NY ' + ny + ' proven');
      }
    });
    check('a cross-period fix reads the same in the daily list (where ' + where + ' knows them)', () => {
      const e = subX(XFR).edit;
      const got = mail && typeof mail.describeChange === 'function' ? mail.describeChange(e) || [] : [];
      if (!got.some(l => /^Removes the /.test(l))) { console.log('          (skipped: the daily list in ' + where + ' does not read cross-period fixes yet)'); return true; }
      // the daily list writes days as "Sat Oct 10", the board as "Sat, Oct 10"
      eq(got.map(l => l.replace(/,/g, '')), C.describeEdit(e, C.TZ).map(l => l.replace(/,/g, '')));
    });
    check('supabase/ts-edit-cross-period-midnight.sql (once it is in the folder) carries the refusals the page and its demo twin say, and keeps every earlier path', () => {
      const f = path.join(ROOT, 'supabase', 'ts-edit-cross-period-midnight.sql');
      if (!fs.existsSync(f)) { console.log('          (skipped: supabase/ts-edit-cross-period-midnight.sql is not here yet)'); return true; }
      const t = fs.readFileSync(f, 'utf8'), q = s => s.replace(/'/g, "''").replace(/\.$/, '');
      const raised = t.split('\n').filter(l => /raise exception '/.test(l)).join('\n');
      const words = [X_MSG.flag, X_MSG.long, 'Gusto has a break after midnight on this shift (on %), which a new end here would leave outside it. Fix it in Gusto', X_MSG.future,
        'A change of this shift on % is waiting or was just sent to Gusto. Cancel it there, or reload after the next sync, then try again',
        'The rest of this shift (on %) is in a pay period Gusto has closed, so its end cannot be fixed here. Fix it in Gusto',
        'This shift ran past midnight in Gusto: end it before midnight on % here (that fixes both days at once). To end it after midnight, change it in Gusto',
        // (review 2026-11-21) the day after, while a fix waits on the first day
        'The end of this shift waits to be fixed from %. Cancel that change first, or reload after the next sync'];
      const missing = words.filter(w => !raised.includes(q(w)));
      ok(!missing.length, 'not raised in the SQL file: ' + J(missing));
      for (const v of ['v_cross', 'v_whole', 'v_blank', 'v_start_only', "c_whole    constant text := '" + C.DELETE_WHOLE_NOTE + "';"]) ok(t.includes(v), v);
      ok(/mod\(d\.work_date - date '2026-10-09', 14\) = 0/.test(t) && t.includes("date '" + C.EDIT_ANCHOR_END + "'"), 'the page\'s pay period grid');
      ok(/if v_whole or v_cross then\s*perform pg_advisory_xact_lock\(hashtext\('ts_edit:' \|\| v_next_id\)\);/.test(t), 'day N, then day N + 1, locked');
      ok(!/[–—]/.test(t), 'no en or em dash');
      const vf = path.join(ROOT, 'supabase', 'ts-edit-cross-period-midnight-verify.sql');
      ok(fs.existsSync(vf) && /^rollback;\s*$/m.test(fs.readFileSync(vf, 'utf8')), 'its verify is there, and rolls back');
    });
  }
}

// ---------------------------------------------------------------------------------------------
// 30. (Gianni 2026-12-04: "yes" to "Delete the whole shift" for run-on shifts of any length; he watches the first real one) a
//     forgotten clock-out Gusto ran past midnight more than once (or ended at its 11:59 PM cut-off, or ran into the next pay
//     period) is deleted as a whole from its first day: DELETE_CHAIN_NOTE with after.days, before.chain on the server
//     (supabase/ts-edit-run-on-shift.sql), one delete per day's part by the worker ('delete-chain', 'delete-chain-cross', held
//     until a supervised run). Made-up people only.
// ---------------------------------------------------------------------------------------------
{
  const boss = { email: 'boss@wizardtrees.com', is_admin: true };
  const NOW_R = Date.parse('2026-10-08T18:00:00Z'), TODAY_R = '2026-10-08';
  // Mon Oct 5 a 3:07 PM tap left a shift open: Gusto kept it on Tue Oct 6 (12:00 AM to 11:59 PM) and Wed Oct 7 (12:00 AM to 7:03 AM)
  const R5 = MSH('r-r', '2026-10-05', '15:07:00', '23:59:59'), R6 = MSH('r-r', '2026-10-06', '00:00:00', '23:59:59'), R7 = MSH('r-r', '2026-10-07', '00:00:00', '07:03:00');
  const RD5 = MROW('2026-10-05', [R5], [MFLAG('start')]), RD6 = MROW('2026-10-06', [R6], [MFLAG('cont')]), RD7 = MROW('2026-10-07', [R7], [MFLAG('cont')]);
  const R3 = [RD5, RD6, RD7];
  // four days: Sun Oct 4 to Wed Oct 7
  const Q4 = MSH('r-q', '2026-10-04', '15:07:00', '23:59:59'), Q5 = MSH('r-q', '2026-10-05', '00:00:00', '23:59:59'), Q6 = MSH('r-q', '2026-10-06', '00:00:00', '23:59:59'), Q7 = MSH('r-q', '2026-10-07', '00:00:00', '07:03:00');
  const Q4R = [MROW('2026-10-04', [Q4], [MFLAG('start')]), MROW('2026-10-05', [Q5], [MFLAG('cont')]), MROW('2026-10-06', [Q6], [MFLAG('cont')]), MROW('2026-10-07', [Q7], [MFLAG('cont')])];
  // two days ended by Gusto's 11:59 PM cut-off (the 12/4 case's shape): Mon Oct 5 3:07 PM, Tue Oct 6 12:00 AM to 11:59 PM, nothing Wed
  const K5 = MSH('r-k', '2026-10-05', '15:07:00', '23:59:59'), K6 = MSH('r-k', '2026-10-06', '00:00:00', '23:59:59');
  const KR = [MROW('2026-10-05', [K5], [MFLAG('start')]), MROW('2026-10-06', [K6], [MFLAG('cutoff')])];
  const flagOf = r => (r.flags || []).some(f => f && f.code === 'midnight_split');
  const nbOf = rows => rows.flatMap(r => r.shifts.filter(s => !s.hours_only && s.in).map(s => ({ id: String(s.id), in: s.in, out: s.out || null, date: r.work_date, breaks: s.breaks || [], flag: flagOf(r) })));
  const near = (raw, rows) => nbOf(rows.filter(r => r.work_date === C.addDays(raw.work_date, -1) || r.work_date === C.addDays(raw.work_date, 1)));
  const MID_R = { fix: true, end: true, whole: true, cross: true, chain: true, chainCross: true };
  const entR = (raw, rows, o) => { const c = Object.assign({ today: TODAY_R, now: NOW_R, mid: MID_R, known: () => true }, o || {});
    return C.editorEntries(raw, c.board || raw, c.edits || [], boss, { today: c.today, now: c.now, neighbors: near(raw, rows), chain: nbOf(rows), chainKnown: c.known, midnight: c.mid }); };
  const byId = rows => { const m = new Map(rows.map(r => [r.id, r])); return id => m.get(id) || null; };
  // the demo twin of ts_edit_submit on the whole delete of a run-on shift (o.input over it, o.list; c: ctx over these days)
  const subR = (row, rows, o, c) => C.submitEdit((o && o.list) || [], row, Object.assign({ shift_id: String(row.shifts[0].id), action: 'delete', note: C.DELETE_CHAIN_NOTE, expect: [],
    after: { days: rows.filter(r => r.work_date > row.work_date).map(r => r.work_date) } }, (o && o.input) || {}),
    Object.assign({ email: boss.email, now: NOW_R, today: TODAY_R, id: 'rc1', dayOf: byId(rows) }, c || {}));
  // the server's words, as the demo twin says them (with a full stop): ts_edit_submit in supabase/ts-edit-run-on-shift.sql
  const R_MSG = {
    flag: 'Only a shift the sync marked as a likely missed clock-out can be deleted as a whole here. Delete it in Gusto.',
    first: "Only the first day's part of a shift Gusto ran past midnight can be deleted as a whole. Change it in Gusto.",
    access: d => 'The rest of this shift (on ' + d + ') is not on a day you can change, so it cannot be deleted as a whole here. Delete it in Gusto.',
    gone: d => 'Gusto does not show the rest of this shift on ' + d + '. Reload after the next sync.',
    future: 'You cannot edit a day that has not happened yet.',
    open: d => 'The rest of this shift (on ' + d + ') is still clocked in, so it cannot be deleted here yet.',
    busy: d => 'A change of this shift on ' + d + ' is waiting or was just sent to Gusto. Cancel it there, or reload after the next sync, then try again.',
    closed: d => 'The rest of this shift (on ' + d + ') is in a pay period Gusto has closed, so it cannot be deleted as a whole here. Fix it in Gusto.',
    periods: 'This shift runs over more than two pay periods in Gusto, so it cannot be deleted as a whole here. Fix it in Gusto.',
    days: 'Gusto keeps this shift on more days than can be changed here. Fix it in Gusto.',
    seen: 'Someone changed this shift since you opened it. Reload and try again.',
    waits: d => 'This shift waits to be deleted as a whole from ' + d + '. Cancel that change first, or reload after the next sync.',
  };
  const HEAD3 = 'Gusto kept this shift running past midnight under one Gusto shift on 3 days, from 3:07 PM Mon, Oct 5 to 7:03 AM Wed, Oct 7 (likely a missed clock-out).';
  check('run-on shift (3 days): one chain on each of its days, read-only; only its first day offers Delete the whole shift, a later day says where', () => {
    const [e5, e6, e7] = R3.map(r => entR(r, R3)[0]);
    eq([e5, e6, e7].map(e => [e.readonly, e.split.role, e.split.chain.at, e.split.chain.first, e.split.chain.parts.map(p => p.date), e.split.whole, e.split.chain.ok, e.split.chain.cross, e.split.chain.cutoff, e.split.chain.run]),
      [['chain', 'long', 0, '2026-10-05', ['2026-10-06', '2026-10-07'], true, true, false, false, true],
       ['chain', 'long', 1, '2026-10-05', ['2026-10-06', '2026-10-07'], false, true, false, false, true],
       ['chain', 'long', 2, '2026-10-05', ['2026-10-06', '2026-10-07'], false, true, false, false, true]]);
    eq(C.chainWhy(e5, C.TZ), HEAD3 + ' Its end time cannot be fixed here: to remove all of it, use Delete the whole shift.');
    eq([C.chainWhy(e7, C.TZ, true), C.chainWhy(e7, C.TZ, false)], [HEAD3 + ' To remove all of it, open Mon, Oct 5 and use Delete the whole shift.', HEAD3 + ' Change it in Gusto.']);
    // a sign-in it is not open to yet (midnight.chain): no whole delete, and the first day says to change it in Gusto
    const no = entR(RD5, R3, { mid: { fix: true, end: true, whole: true, cross: true } })[0];
    eq([no.readonly, no.split.whole, no.split.chain.ok, C.chainWhy(no, C.TZ)], ['chain', false, true, HEAD3 + ' Change it in Gusto.']);
    // without the days around it (another caller of editorEntries): as before, the part over more than two days is read-only
    const old = C.editorEntries(RD5, RD5, [], boss, { today: TODAY_R, now: NOW_R, neighbors: near(RD5, R3), midnight: MID_R })[0];
    eq([old.readonly, old.split.role, 'chain' in old.split, old.split.whole], ['split', 'long', false, false]);
    // its times never go: nothing typed on a read-only part is sent
    const t = entR(RD5, R3)[0]; t.outT = '17:00';
    eq(C.editPlan(RD5, [t], {}).ops, []);
    for (const w of [HEAD3, C.chainWhy(e7, C.TZ, true)]) ok(!/[–—]/.test(w), 'no en or em dash: ' + w);
  });
  check('run-on shift: Delete the whole shift goes as one delete with the chain marker and the days it takes, after a question that names every day', () => {
    const en = entR(RD5, R3); en[0].del = true;
    const p = C.editPlan(RD5, en, {});
    eq(p.errors, {});
    eq(p.ops.map(o => [o.type, o.action, o.shift_id, o.note, o.whole, o.chain, o.after, o.expect]), [['submit', 'delete', 'r-r', C.DELETE_CHAIN_NOTE, true, true, { days: ['2026-10-06', '2026-10-07'] }, []]]);
    eq(C.DELETE_CHAIN_NOTE, 'Delete the whole shift on every day', 'the words the server and the worker read');
    eq(C.wholeMinutes(en[0], C.TZ), { first: 533, carried: 1863, total: 2396 }, "Gusto's minutes: each 11:59:59 PM counts as midnight");
    eq(C.wholeDayMinutes(en[0], C.TZ), [{ date: '2026-10-05', min: 533 }, { date: '2026-10-06', min: 1440 }, { date: '2026-10-07', min: 423 }]);
    eq(C.wholeText(en[0], C.TZ), 'This deletes the whole shift from 3:07 PM Mon, Oct 5 to 7:03 AM Wed, Oct 7: 8 h 53 min on Mon, Oct 5, 24 h on Tue, Oct 6 and 7 h 3 min on Wed, Oct 7 (39 h 56 min in all). Gusto kept it as one shift past midnight on every one of these days (likely a missed clock-out), so each of them loses these hours.');
    eq([C.wholeConfirmText(en[0], C.TZ), C.wholeYesText(en[0])], ['Delete the whole shift from 3:07 PM Mon, Oct 5 to 7:03 AM Wed, Oct 7? All 3 days lose its 39 h 56 min.', 'Delete all 3 days']);
    // a meal on its middle day comes off that day
    const RM6 = MROW('2026-10-06', [MSH('r-r', '2026-10-06', '00:00:00', '23:59:59', [['12:00', '12:30', 'meal'], ['15:00', '15:10', 'rest']])], [MFLAG('cont')]);
    const em = entR(RD5, [RD5, RM6, RD7])[0];
    eq(C.wholeDayMinutes(em, C.TZ).map(d => d.min), [533, 1410, 423]);
    // a day of its own shifts is fine: another shift on the first day goes with it in the same Save, the whole delete first in order
    const RX = MROW('2026-10-05', [MSH('r-x', '2026-10-05', '08:00:00', '14:00:00'), R5], [MFLAG('start')]);
    const ex = entR(RX, [RX, RD6, RD7]); ex[1].del = true; ex[0].outT = '15:06';
    const px = C.editPlan(RX, ex, {});
    eq([px.errors, px.ops.map(o => [o.action, o.shift_id, !!o.chain])], [{}, [['update', 'r-x', false], ['delete', 'r-r', true]]]);
    for (const w of [C.wholeText(en[0], C.TZ), C.wholeConfirmText(en[0], C.TZ), C.wholeYesText(en[0])]) ok(!/[–—]/.test(w), 'no en or em dash: ' + w);
  });
  check('run-on shift: four days, and two ended by Gusto\'s 11:59 PM cut-off (once the day after is over and read), are deleted the same way', () => {
    const q = entR(Q4R[0], Q4R)[0]; q.del = true;
    eq([q.split.chain.parts.length, C.wholeYesText(q), C.editPlan(Q4R[0], [q], {}).ops.map(o => o.after)], [3, 'Delete all 4 days', [{ days: ['2026-10-05', '2026-10-06', '2026-10-07'] }]]);
    // two days to Gusto's cut-off: one chain ('long' by splitRole), deleted with the chain marker; the old two-day path refuses a part ending 11:59 PM
    const k = entR(KR[0], KR)[0];
    eq([k.readonly, k.split.role, k.split.chain.cutoff, k.split.chain.run, k.split.whole, C.wholeYesText(k)], ['chain', 'long', true, true, true, 'Delete both days']);
    k.del = true;
    eq(C.editPlan(KR[0], [k], {}).ops.map(o => [o.note, o.after]), [[C.DELETE_CHAIN_NOTE, { days: ['2026-10-06'] }]]);
    // ... not while the day after the cut-off has not been read (it may go on there) or has not happened yet
    eq(entR(KR[0], KR, { known: () => false })[0].split.whole, false, 'Wed Oct 7 not read');
    eq(entR(KR[0], KR, { today: '2026-10-06', now: Date.parse('2026-10-06T20:00:00Z') })[0].split.whole, false, 'Wed Oct 7 has not happened');
    // a later day the sync did not flag, or a last part still clocked in: no whole delete
    eq(entR(RD5, [RD5, MROW('2026-10-06', [R6], []), RD7])[0].split.chain.ok, false, 'Tue Oct 6 not flagged');
    const open = [RD5, RD6, MROW('2026-10-07', [MSH('r-r', '2026-10-07', '00:00:00', null)], [])];
    eq([entR(RD5, open)[0].split.chain.ok, entR(RD5, open)[0].split.whole], [false, false], 'still clocked in on Wed Oct 7');
  });
  check('run-on shift: Save reads every day it takes again (and the day after a cut-off), and nothing goes when one of them is not what the editor showed', () => {
    const en = entR(RD5, R3)[0];
    const rows = (...rs) => Object.fromEntries(rs.map(r => [r.work_date, r]));
    eq([C.chainReadDays(en), C.chainRestSame(en, rows(RD6, RD7))], [['2026-10-06', '2026-10-07'], true]);
    eq(C.chainRestSame(en, rows(RD6, MROW('2026-10-07', [MSH('r-r', '2026-10-07', '00:00:00', '09:15:00')], [MFLAG('cont')]))), false, 'a later clock-out on its last day');
    eq(C.chainRestSame(en, rows(MROW('2026-10-06', [MSH('r-r', '2026-10-06', '00:00:00', '23:59:59', [['12:00', '12:30', 'meal']])], [MFLAG('cont')]), RD7)), false, 'a meal added on its middle day');
    eq(C.chainRestSame(en, rows(RD6)), false, 'its last day gone');
    eq(C.chainRestSame(en, rows(RD6, MROW('2026-10-07', [MSH('r-r', '2026-10-07', '00:00:00', '07:03:40')], [MFLAG('cont')]))), true, 'to the minute, as everywhere');
    const k = entR(KR[0], KR)[0];
    eq(C.chainReadDays(k), ['2026-10-06', '2026-10-07'], 'and the day after the cut-off');
    eq([C.chainRestSame(k, rows(KR[1])), C.chainRestSame(k, rows(KR[1], MROW('2026-10-07', [MSH('r-k', '2026-10-07', '00:00:00', '06:00:00')], [MFLAG('cont')])))], [true, false], 'it went on there since');
    const sv = appFn('saveDayEdits');
    ok(/if \(wen && restOp\.chain\) \{\s*const cr = await readChainDays\(raw, C\.chainReadDays\(wen\)\)/.test(sv) && /!cr\.ok \|\| !C\.chainRestSame\(wen, cr\.rows\)/.test(sv)
      && sv.indexOf('await refreshDay(k)') < sv.indexOf('readChainDays(raw') && sv.indexOf('readChainDays(raw') < sv.indexOf('runEditOp('), 'read after the day itself, before anything is sent');
    ok(sv.includes("'The rest of this shift from ' + first + ' on changed since you opened this day. Reload it and try again.'") && /E\.stale = cr\.ok;/.test(sv), 'said plainly, with Reload this day');
    const rc = appFn('readChainDays');
    ok(/if \(DEMO\) \{ for \(const d of dates\) rows\[d\] = dayRaw\(idOf\(d\)\); return \{ ok: true, rows \}; \}/.test(rc) && /const r = await refreshDay\(idOf\(d\)\);/.test(rc)
      && /\.eq\('company', raw\.company\)\.eq\('employee_uuid', raw\.employee_uuid\)\.in\('work_date', rest\)/.test(rc), 'a loaded day through refreshDay, the rest in one read');
  });
  check("run-on shift: the demo twin of ts_edit_submit keeps every carried part, and refuses in the server's words everything the server refuses", () => {
    const err = (row, rows, o, c) => subR(row, rows, o, c).error;
    const r = subR(RD5, R3, { input: { note: C.DELETE_CHAIN_NOTE + ': a tap after the clock-out ran it on' } });
    ok(r.ok, r.error);
    const e = r.edit, chain = [Object.assign(C.shiftSnap(R6), { date: '2026-10-06' }), Object.assign(C.shiftSnap(R7), { date: '2026-10-07' })];
    eq(e.before, Object.assign(C.shiftSnap(R5), { carried: chain[0], chain }), 'before: the first part, the next day\'s as carried, every carried part as chain');
    eq([e.action, e.after, e.times_status, e.breaks_status, C.isWholeDelete(e), C.isChainDelete(e)], ['delete', null, 'none', 'pending', true, true]);
    ok(C.isChainDelete(subR(RD5, R3, { input: { note: 'delete the whole shift ON EVERY DAY' } }).edit), 'the marker in any case');
    ok(subR(Q4R[0], Q4R).ok && subR(KR[0], KR).ok, 'four days, and two to the cut-off');
    eq(subR(KR[0], KR).edit.before.chain.map(c => c.date), ['2026-10-06']);
    eq(err(MROW('2026-10-05', [R5]), R3), R_MSG.flag, 'its first day not flagged');
    eq(err(RD6, R3, { input: { after: { days: ['2026-10-07'] } } }), R_MSG.first, 'from a later day');
    eq(err(RD5, [RD5, RD7]), R_MSG.access('Tue Oct 6'), 'no row the day after');
    eq(err(RD5, R3, {}, { canView: x => x.work_date !== '2026-10-07' }), R_MSG.access('Wed Oct 7'), 'a later day this sign-in cannot see');
    eq(err(RD5, [RD5, MROW('2026-10-06', [MSH('r-o', '2026-10-06', '00:00:00', '07:03:00')], [MFLAG('cont')])]), R_MSG.gone('Tue Oct 6'), 'another id after midnight');
    eq(err(RD5, [RD5, RD6, MROW('2026-10-07', [MSH('r-r', '2026-10-07', '00:00:00', null)], [])]), R_MSG.open('Wed Oct 7'), 'still clocked in on its last day');
    eq(err(RD5, [RD5, MROW('2026-10-06', [R6], []), RD7]), R_MSG.flag, 'a later day not flagged');
    // its last part to Gusto's cut-off today: tomorrow has not happened, so it may go on
    const T6 = MROW('2026-10-06', [MSH('r-t', '2026-10-06', '15:07:00', '23:59:59')], [MFLAG('start')]), T7 = MROW('2026-10-07', [MSH('r-t', '2026-10-07', '00:00:00', '23:59:59')], [MFLAG('cont')]);
    const T8 = MROW('2026-10-08', [MSH('r-t', '2026-10-08', '00:00:00', '23:59:59')], [MFLAG('cont')]);
    eq(err(T6, [T6, T7, T8]), R_MSG.future, 'the day after its last part has not happened');
    // two days that do not look like a missed clock-out (8 hours, nobody back in): refused as two days are
    const S5 = MROW('2026-10-05', [MSH('r-s', '2026-10-05', '22:00:00', '23:59:59')], [MFLAG('start')]), S6 = MROW('2026-10-06', [MSH('r-s', '2026-10-06', '00:00:00', '06:00:00')], [MFLAG('cont')]);
    eq(err(S5, [S5, S6]), R_MSG.flag, 'real overnight work');
    // a change of that id waiting on a later day
    const w7 = MED(RD7, R7, { id: 'rw7', action: 'delete', after: null, note: C.END_AT_MIDNIGHT_NOTE, breaks_status: 'pending' });
    eq(err(RD5, R3, { list: [w7] }), R_MSG.busy('Wed Oct 7'));
    // the days the page showed must be the ones found
    eq([err(RD5, R3, { input: { after: { days: ['2026-10-06'] } } }), err(RD5, R3, { input: { after: null } }), err(RD5, R3, { input: { after: { days: ['2026-10-06', '2026-10-07', '2026-10-08'] } } })],
      [R_MSG.seen, R_MSG.seen, R_MSG.seen]);
    // while it waits, nothing else of that shift goes on any of its later days (the day after in the two-day words)
    const on = (row, input) => C.submitEdit([e], row, Object.assign({ shift_id: 'r-r', expect: [] }, input), { email: boss.email, now: NOW_R, today: TODAY_R, id: 'ry' });
    eq([on(RD7, { action: 'note', after: null, note: 'Left at 7' }).error, on(RD7, { action: 'update', after: Object.assign(C.shiftSnap(R7), { out: MT('2026-10-07', '06:00') }) }).error,
      on(RD6, { action: 'delete', after: null }).error], [R_MSG.waits('Mon Oct 5'), R_MSG.waits('Mon Oct 5'), R_MSG.waits('Mon Oct 5')]);
    ok(on(RD7, { action: 'note', after: null, note: 'Left at 7' }).ok === false && C.submitEdit([Object.assign({}, e, { cancelled_at: '2026-10-08T18:05:00Z', breaks_status: 'cancelled' })], RD7,
      { shift_id: 'r-r', action: 'note', after: null, note: 'Left at 7', expect: [] }, { email: boss.email, now: NOW_R, today: TODAY_R, id: 'rz' }).ok, 'cancelled: its days are free again');
    for (const m of Object.values(R_MSG).map(x => typeof x === 'function' ? x('Wed Oct 7') : x)) ok(!/[–—]/.test(m), 'no en or em dash: ' + m);
  });
  check('run-on shift: once saved it shows on every day it takes (a copy on each), reads the same everywhere, and waits for the run Gianni watches', () => {
    const e = subR(RD5, R3).edit;
    const sh = C.wholeShadows([e]);
    eq(sh.map(x => [x.id, x.day_id, x.work_date, x.shadow_of, x.before.in, x.before.out]), [['rc1', 'filifera:m1:2026-10-06', '2026-10-06', 'rc1', R6.in, R6.out], ['rc1', 'filifera:m1:2026-10-07', '2026-10-07', 'rc1', R7.in, R7.out]]);
    const out = C.overlayRows(R3, [e].concat(sh), { now: NOW_R, todayOf: () => TODAY_R });
    eq(out.map(x => x.shifts.map(s => String(s.id))), [[], [], []], 'every part goes from the board');
    const words = 'Delete the whole shift from 3:07 PM Mon, Oct 5 to 7:03 AM Wed, Oct 7 (3 days)';
    eq([C.describeEdit(e, C.TZ), C.describeEdit(sh[0], C.TZ), C.describeEdit(sh[1], C.TZ)], [[words], [words], [words]], 'the same words on every day');
    eq(C.wholeChain(e), { days: ['2026-10-05', '2026-10-06', '2026-10-07'], cross: false });
    eq([C.wholeChain(sh[1]), C.wholeChain(subR(RD5, R3).edit) !== null, C.wholeChain(ED({ id: 'p1', action: 'delete', breaks_status: 'pending' }))], [C.wholeChain(e), true, null]);
    // its later days: deleted with it, no buttons (the first day keeps Keep this shift)
    const ce = entR(RD7, R3, { board: out[2], edits: sh });
    eq([ce[0].readonly, ce[0].del, ce[0].pendingIds], ['chain', true, ['rc1']]);
    // Keep this shift on the first day takes it back (an update of the part as Gusto has it), never a change of its times
    const fe = entR(RD5, R3, { board: out[0], edits: [e] }), f = fe[0];
    eq([f.readonly, f.del, f.pendingIds, f.split.whole], ['chain', true, ['rc1'], true]);
    eq(C.editPlan(RD5, fe, {}), { ops: [], errors: {} }, 'left waiting: nothing to send');
    f.del = false;
    eq(C.editPlan(RD5, fe, {}).ops.map(o => [o.action, o.shift_id, o.after.in, o.after.out, o.expect]), [['update', 'r-r', R5.in, R5.out, ['rc1']]]);
  });
  // (review 2026-12-04) the server's overlap check now leaves out a later day's part of a whole delete that waits (or was sent
  // since that row's last sync), as the page has: the real hours can be added on those days. The page checks overlaps in Save
  // (editPlan, from the board); its demo twin of ts_edit_submit has no overlap check of its own and stores the add.
  check('run-on shift (review 2026-12-04): while its whole delete waits, or was sent before the next sync, the real hours can be added on its later days', () => {
    const add = (row, rows, board, edits, key) => {
      const en = entR(row, rows, { board, edits });
      en.push(Object.assign(C.newEntry(key), { inT: '09:00', outT: '17:00' }));
      return { en, plan: C.editPlan(row, en, {}) };
    };
    const e = subR(RD5, R3).edit, sh = C.wholeShadows([e]);
    const out = C.overlayRows(R3, [e].concat(sh), { now: NOW_R, todayOf: () => TODAY_R });
    // waiting: the middle day's 12:00 AM to 11:59 PM part shows deleted, and a 9 AM to 5 PM shift added there goes
    const w = add(RD6, R3, out[1], sh, 'n1');
    eq([w.en[0].readonly, w.en[0].del], ['chain', true]);
    eq([w.plan.errors, w.plan.ops.map(o => [o.type, o.action, o.shift_id])], [{}, [['submit', 'add', null]]]);
    const stored = C.submitEdit([e], RD6, { shift_id: null, action: 'add', after: w.plan.ops[0].after }, { email: boss.email, now: NOW_R, today: TODAY_R, id: 'ra1' });
    ok(stored.ok, stored.error);
    eq([stored.edit.action, stored.edit.day_id, stored.edit.times_status], ['add', RD6.id, 'pending'], 'the demo twin stores it, as the server now does');
    // sent, applied after the last sync of Tue Oct 6 (its row still shows the part): the same
    const sent = Object.assign({}, e, { breaks_status: 'applied', breaks_applied_at: '2026-10-08T18:05:00Z' }), sh2 = C.wholeShadows([sent]);
    const out2 = C.overlayRows(R3, [sent].concat(sh2), { now: NOW_R, todayOf: () => TODAY_R });
    const s = add(RD6, R3, out2[1], sh2, 'n2');
    eq([s.en[0].del, s.plan.errors, s.plan.ops.map(o => o.action)], [true, {}, ['add']]);
    // cancelled: the part is Gusto's again on the board, and the same add is an overlap (on the server too: its O4 rows)
    const gone = Object.assign({}, e, { breaks_status: 'cancelled', cancelled_at: '2026-10-08T18:05:00Z', cancelled_by: boss.email });
    const out3 = C.overlayRows(R3, [gone].concat(C.wholeShadows([gone])), { now: NOW_R, todayOf: () => TODAY_R });
    const c = add(RD6, R3, out3[1], [], 'n3');
    eq([c.en[0].del, c.plan.ops, c.plan.errors.n3.map(x => [x.code, x.msg])], [false, [], [['shift_overlap', 'This shift overlaps the 12:00 AM to 11:59 PM shift.']]]);
  });
  // The page's own rule for a whole delete the worker holds (its C.setWholeHeld call), run as written
  check('run-on shift: held in California until CA:delete-chain, in New York until NY:delete-chain; across a pay period by the cross switches; two days as before', () => {
    const m = block('ts-app').match(/C\.setWholeHeld\((e => \{[\s\S]*?\})\);\n/);
    const rule = proven => new Function('EDIT_PROVEN', 'dayRaw', 'rowRegion', 'C', 'return ' + m[1] + ';')(proven, () => null, r => r.region || C.regionOfCompany(r.company), C);
    const ch = subR(RD5, R3).edit, ny = Object.assign({}, ch, { region: 'NY', company: 'wtny' });
    const X8 = MROW('2026-10-08', [MSH('r-x', '2026-10-08', '15:07:00', '23:59:59')], [MFLAG('start')]), X9 = MROW('2026-10-09', [MSH('r-x', '2026-10-09', '00:00:00', '23:59:59')], [MFLAG('cont')]);
    const X10 = MROW('2026-10-10', [MSH('r-x', '2026-10-10', '00:00:00', '07:03:00')], [MFLAG('cont')]);
    const cx = subR(X8, [X8, X9, X10], {}, { today: '2026-10-12', now: Date.parse('2026-10-12T18:00:00Z') }).edit;
    ok(cx && C.wholeChain(cx).cross, 'a chain into the next pay period');
    const held = proven => { const f = rule(proven); return [ch, ny, cx].map(f); };
    const none = { midnightDelete: true, nyMidnightDelete: true, chainDelete: false, nyChainDelete: false, chainCross: false, nyChainCross: false };
    eq(held(none), [true, true, true], 'a proven two-day delete unlocks none of them');
    eq(held(Object.assign({}, none, { chainDelete: true })), [false, true, true]);
    eq(held(Object.assign({}, none, { chainDelete: true, nyChainDelete: true })), [false, false, true]);
    eq(held(Object.assign({}, none, { chainCross: true })), [true, true, false]);
    const two = C.submitEdit([], MROW('2026-10-06', [MSH('w-r', '2026-10-06', '16:35:06', '23:59:59')], [MFLAG('start')]), { shift_id: 'w-r', action: 'delete', after: null, note: C.DELETE_WHOLE_NOTE, expect: [] },
      { email: boss.email, now: NOW_R, today: TODAY_R, id: 'w2', next: MROW('2026-10-07', [MSH('w-r', '2026-10-07', '00:00:00', '07:03:00')], [MFLAG('cont')]) }).edit;
    eq([rule(Object.assign({}, none, { midnightDelete: false }))(two), rule(none)(two), C.wholeChain(two)], [true, false, null], 'two days: its own switch, as before');
  });
  check('run-on shift into the next pay period: two days with a real clock-out keep their fixes and take the whole delete by the cross switch; three days are one chain', () => {
    const T12 = '2026-10-12', N12 = Date.parse('2026-10-12T18:00:00Z');
    const F9 = MROW('2026-10-09', [MSH('r-f', '2026-10-09', '15:07:00', '23:59:59')], [MFLAG('start')]), S10 = MROW('2026-10-10', [MSH('r-f', '2026-10-10', '00:00:00', '07:03:00')], [MFLAG('cont')]);
    const f = entR(F9, [F9, S10], { today: T12, now: N12 })[0];
    eq([f.readonly || null, f.split.role, f.split.cross, f.split.fix, f.split.chain.cross, f.split.chain.run, f.split.whole], [null, 'first', true, true, true, false, true]);
    eq(entR(F9, [F9, S10], { today: T12, now: N12, mid: { fix: true, cross: true, whole: true, chain: true } })[0].split.whole, false, 'without the cross switch (chainCross)');
    f.del = true;
    eq(C.editPlan(F9, [f], {}).ops.map(o => [o.note, o.chain, o.after]), [[C.DELETE_CHAIN_NOTE, true, { days: ['2026-10-10'] }]]);
    eq(C.wholeYesText(f), 'Delete both days');
    const r = subR(F9, [F9, S10], {}, { today: T12, now: N12 });
    ok(r.ok, r.error);
    eq([r.edit.before.chain.map(c => c.date), C.wholeChain(r.edit).cross, C.describeEdit(r.edit, C.TZ)], [['2026-10-10'], true, ['Delete the whole shift from 3:07 PM Fri, Oct 9 to 7:03 AM Sat, Oct 10 (both days)']]);
    eq(subR(F9, [F9, S10], {}, { today: T12, now: N12, closedOn: x => x.work_date >= '2026-10-10' }).error, R_MSG.closed('Sat Oct 10'), 'its next pay period closed in Gusto');
    // the old two-day marker across a pay period's end: refused as before (the next pay period)
    eq(C.submitEdit([], F9, { shift_id: 'r-f', action: 'delete', after: null, note: C.DELETE_WHOLE_NOTE, expect: [] }, { email: boss.email, now: N12, today: T12, id: 'w3', next: S10 }).error,
      'The rest of this shift (on Sat Oct 10) is in the next pay period, so it cannot be deleted as a whole here. Fix it in Gusto.');
    // three days, Thu Oct 8 to Sat Oct 10: one chain, read-only, its days in two pay periods
    const X8 = MROW('2026-10-08', [MSH('r-x', '2026-10-08', '15:07:00', '23:59:59')], [MFLAG('start')]), X9 = MROW('2026-10-09', [MSH('r-x', '2026-10-09', '00:00:00', '23:59:59')], [MFLAG('cont')]);
    const X10 = MROW('2026-10-10', [MSH('r-x', '2026-10-10', '00:00:00', '07:03:00')], [MFLAG('cont')]), XR = [X8, X9, X10];
    const x = entR(X8, XR, { today: T12, now: N12 })[0];
    eq([x.readonly, x.split.chain.cross, x.split.whole], ['chain', true, true]);
    eq(entR(X8, XR, { today: T12, now: N12, mid: Object.assign({}, MID_R, { chainCross: false }) })[0].split.whole, false, 'its own switch');
    eq(entR(X8, XR, { today: T12, now: N12, mid: Object.assign({}, MID_R, { chain: false }) })[0].split.whole, true, 'the one-period switch is not it');
  });
  check('page: a run-on shift in the editor: the days it may run over are read as it opens, its parts drawn as one, Save asks and reads them again, an older server is taken back, and who gets it', () => {
    const app = block('ts-app');
    const nd = appFn('neighborDays'), cd = appFn('chainDates'), cn = appFn('chainNeighbors'), oe = appFn('openEditor');
    ok(/const want = chainDates\(raw\)\.filter\(d => !\(S\.fetched \|\| \[\]\)\.some\(f => f\.from <= d && d <= f\.to\)\);/.test(nd) && /return Object\.assign\(\(data \|\| \[\]\)\.map\(r => C\.normRow\(r\)\), \{ days: want \}\);/.test(nd), 'the days read, and which');
    ok(/for \(let k = 1 - C\.CHAIN_MAX_DAYS; k < C\.CHAIN_MAX_DAYS; k\+\+\)/.test(cd) && /C\.canEditDate\(d, today\) && d <= today/.test(cd) && /return near;/.test(cd), 'more days only for a day with a part at midnight, inside the editable window');
    ok(/const flag = \(r\.flags \|\| \[\]\)\.some\(f => f && f\.code === 'midnight_split'\);/.test(cn) && /E\.nbRows/.test(cn), 'the shifts around, with each day\'s flag');
    ok(/E\.nbRows = nb; E\.nbDays = nb\.days \|\| \[\];/.test(oe) && /function dayKnown\(d\) \{ return \(S\.fetched \|\| \[\]\)\.some\(f => f\.from <= d && d <= f\.to\) \|\| \(E\.nbDays \|\| \[\]\)\.includes\(d\); \}/.test(app), 'which days are known');
    const eh = appFn('entryHtml'), ch = appFn('chainHtml');
    ok(/if \(en\.readonly === 'chain'\) return chainHtml\(en, label, pend, times\);/.test(eh), 'its parts drawn by chainHtml');
    ok(/data-act="ed-del" data-ek="\$\{en\.key\}">Delete the whole shift<\/button>/.test(ch) && /data-act="ed-undel" data-ek="\$\{en\.key\}">Keep this shift<\/button>/.test(ch)
      && /C\.wholeText\(en, tz\)/.test(ch) && /Goes with the whole shift deleted from \$\{firstDay\} \(waiting to go to Gusto\)\./.test(ch)
      && /data-act="ed-open-day" data-k="\$\{key\}"/.test(ch) && /\(ch\.cross \? mayChainCross\(firstRow\) : mayChain\(firstRow\)\)/.test(ch), 'the first day deletes; a later day opens it');
    const sv = appFn('saveDayEdits');
    ok(/if \(op\.chain && !\(res\.edit && res\.edit\.before && Array\.isArray\(res\.edit\.before\.chain\)\)\) \{/.test(sv) && /en\.err = CHAIN_OFF;/.test(sv)
      && sv.indexOf('op.chain && !(res.edit') < sv.indexOf('op.whole && !(res.edit'), 'a server older than the SQL file: taken back at once, in its own words');
    ok(app.includes("const CHAIN_OFF = 'Deleting a shift that ran on over several days is not switched on yet: delete it in Gusto, one day at a time.';"), 'said plainly');
    ok(/dayOf: op\.chain \? \(id => dayRaw\(id\)\) : null/.test(appFn('runEditOp')), 'demo: every later day goes to the twin');
    ok(/function mayChain\(r\) \{ return mayEdit\(rowRegion\(r\) === 'NY' \? 'nyChainDelete' : 'chainDelete'\); \}/.test(app)
      && /function mayChainCross\(r\) \{ return mayEdit\(rowRegion\(r\) === 'NY' \? 'nyChainCross' : 'chainCross'\); \}/.test(app), 'by the day\'s region, admins and full viewers until proven');
  });
  // its twins: the worker's marker and kinds (TS_GUSTO_SYNC_DIR's, else ~/gusto-sync's), the daily list's words, the SQL file
  {
    const dir = process.env.TS_GUSTO_SYNC_DIR || path.join(os.homedir(), 'gusto-sync'), where = dir.replace(os.homedir(), '~');
    let plan = null, mail = null;
    try { const f = path.join(dir, 'ts-edit-plan.mjs'); plan = fs.existsSync(f) ? await import(pathToFileURL(f).href) : null; } catch (e) { plan = null; }
    try { const f = path.join(dir, 'ts-edit-mail.mjs'); mail = fs.existsSync(f) ? await import(pathToFileURL(f).href) : null; } catch (e) { mail = null; }
    check('the worker reads the same chain marker and stored shape, and holds its own kinds (where ' + where + ' has it)', () => {
      if (!plan || !('DELETE_CHAIN_NOTE' in plan)) { console.log('          (skipped: the worker in ' + where + ' does not know run-on shifts yet)'); return true; }
      eq(plan.DELETE_CHAIN_NOTE, C.DELETE_CHAIN_NOTE);
      const e = subR(RD5, R3).edit;
      eq([plan.isWholeDelete(e), plan.isChainDelete(e), plan.wantsChainDelete(e), (plan.wholeCarried(e) || []).map(c => c.date)], [true, true, true, ['2026-10-06', '2026-10-07']]);
      ok(plan.WRITE_KINDS['delete-chain'] && plan.WRITE_KINDS['delete-chain-cross'], 'its kinds');
      ok(!plan.PROVEN_BUILTIN.some(k => /delete-chain/.test(k)), 'never proven by the code');
    });
    check('a run-on shift\'s whole delete reads the same way in the daily list (where ' + where + ' knows it)', () => {
      const got = mail && typeof mail.describeChange === 'function' ? (mail.describeChange(subR(RD5, R3).edit) || [])[0] || '' : '';
      if (!/\(3 days\)$/.test(got)) { console.log('          (skipped: the daily list in ' + where + ' does not read run-on shifts yet)'); return true; }
      ok(/^Delete the whole shift from 3:07 PM Mon Oct 5 to 7:03 AM Wed Oct 7 \(3 days\)$/.test(got), got);
    });
    check('supabase/ts-edit-run-on-shift.sql (once it is in the folder) carries the marker and the refusals the page and its demo twin say, and keeps every earlier path', () => {
      const f = path.join(ROOT, 'supabase', 'ts-edit-run-on-shift.sql');
      if (!fs.existsSync(f)) { console.log('          (skipped: supabase/ts-edit-run-on-shift.sql is not here yet)'); return true; }
      const t = fs.readFileSync(f, 'utf8'), q = s => s.replace(/'/g, "''").replace(/\.$/, '');
      const raised = t.split('\n').filter(l => /raise exception '/.test(l)).join('\n');
      const words = Object.values(R_MSG).map(x => q(typeof x === 'function' ? x('%') : x));
      const missing = words.filter(w => !raised.includes(w));
      ok(!missing.length, 'not raised in the SQL file: ' + J(missing));
      for (const v of ['v_chain', 'v_cross', 'v_whole', 'v_blank', 'v_start_only', "c_chain    constant text := '" + C.DELETE_CHAIN_NOTE + "';", "c_whole    constant text := '" + C.DELETE_WHOLE_NOTE + "';"]) ok(t.includes(v), v);
      ok(/perform pg_advisory_xact_lock\(hashtext\('ts_edit:' \|\| v_cday\.id\)\);/.test(t), 'each later day locked, in day order');
      ok(t.includes("date '" + C.EDIT_ANCHOR_END + "'"), 'the page\'s pay period grid');
      ok(!/[–—]/.test(t), 'no en or em dash');
      // (review 2026-12-04) the overlap check leaves out a later day's part of a whole delete waiting (or sent since the row's last
      // sync) whose before.carried or before.chain names that day, of the same person and id, within 28 days
      const ov = t.slice(t.indexOf('-- no overlap with the day\'s other shifts'), t.indexOf('raise exception \'This shift overlaps the % to % shift\''));
      ok(/and not exists \(select 1 from public\.ts_edits e\s+where e\.company = d\.company and e\.employee_uuid = d\.employee_uuid and e\.shift_id = s->>'id'\s+and e\.action = 'delete' and e\.work_date < d\.work_date and e\.work_date >= d\.work_date - 28\s+and \(\(jsonb_typeof\(e\.before->'carried'\) = 'object'\s+and e\.before->'carried'->>'date' = to_char\(d\.work_date, 'YYYY-MM-DD'\)\)\s+or \(jsonb_typeof\(e\.before->'chain'\) = 'array'\s+and exists \(select 1 from jsonb_array_elements\(e\.before->'chain'\) c\s+where jsonb_typeof\(c\) = 'object' and c->>'date' = to_char\(d\.work_date, 'YYYY-MM-DD'\)\)\)\)\s+and \(e\.breaks_status in \('pending', 'applying'\)\s+or \(e\.breaks_status = 'applied' and e\.breaks_applied_at > d\.synced_at\)\)\)/.test(ov),
        'the overlap check leaves out a waiting whole delete\'s later parts');
      const vf = path.join(ROOT, 'supabase', 'ts-edit-run-on-shift-verify.sql');
      ok(fs.existsSync(vf) && /^rollback;\s*$/m.test(fs.readFileSync(vf, 'utf8')), 'its verify is there, and rolls back');
      ok(/'O1b \.\.\. the real hours added on its middle day/.test(fs.readFileSync(vf, 'utf8')) && /'O2e applied, before the next sync of N \+ 1/.test(fs.readFileSync(vf, 'utf8')),
        'its verify adds the real hours on a waiting, and an applied, whole delete\'s later days');
    });
  }
}

// not a check: a reminder that the page links these files, so they must be committed with it, by name
// ---------------------------------------------------------------------------------------------
// Missed punch requests (Gianni 2026-12-09, supabase/ts-edit-approval.sql): a lead's request waits for Gianni's OK
// ---------------------------------------------------------------------------------------------
check('Missed punch: the plan for a missed clock-in, clock-out, both, or a whole shift, sent as one request (ts_edit_request)', () => {
  const NOW = '2026-10-06T17:00:00Z';   // 10 AM Pacific on the fixtures' day
  const base = { who: { email: 'lead@wizardtrees.com', is_admin: false }, now: NOW, edits: [], neighbors: [] };
  // forgot to clock in, still working: the start alone (waits for the clock-out)
  const open = edRow([ES('s1', '06:17', null, [])]);
  let p = C.missedPunchPlan(Object.assign({ raw: open, board: open, startT: '06:06', reason: 'forgot to clock in' }, base));
  ok(!p.error && p.op.request && p.op.action === 'update' && p.op.shift_id === 's1' && p.op.after.out === null && p.waits && p.what === 'start', 'start alone on a running shift: ' + J(p.error || p.op));
  ok(C.sameMinute(p.op.after.in, EP('06:06')), 'the new start');
  p = C.missedPunchPlan(Object.assign({ raw: open, board: open, startT: '06:06', endT: '15:00', reason: 'x y' }, base));
  ok(/still clocked in/.test(p.error || ''), 'no end on a shift still clocked in');
  // a reason is required, and something to change
  ok(/Say what happened/.test(C.missedPunchPlan(Object.assign({ raw: open, board: open, startT: '06:06', reason: ' ' }, base)).error), 'reason required');
  ok(/start, the real end, or both/.test(C.missedPunchPlan(Object.assign({ raw: open, board: open, reason: 'x' }, base)).error), 'a time required');
  // a finished shift: start, end, both (read the next morning, so no time is later than now)
  Object.assign(base, { now: '2026-10-07T16:00:00Z' });
  const done = edRow([ED_S1]);
  p = C.missedPunchPlan(Object.assign({ raw: done, board: done, startT: '06:30', reason: 'forgot to clock in' }, base));
  ok(!p.error && p.what === 'start' && C.sameMinute(p.op.after.in, EP('06:30')) && C.sameMinute(p.op.after.out, EP('15:30')) && p.op.after.breaks.length === 2, 'start on a finished shift keeps its end and breaks');
  p = C.missedPunchPlan(Object.assign({ raw: done, board: done, endT: '16:00', reason: 'forgot to clock out' }, base));
  ok(!p.error && p.what === 'end' && C.sameMinute(p.op.after.out, EP('16:00')) && C.sameMinute(p.op.after.in, EP('07:00')), 'end on a finished shift');
  p = C.missedPunchPlan(Object.assign({ raw: done, board: done, startT: '06:30', endT: '16:00', reason: 'both' }, base));
  ok(!p.error && p.what === 'both', 'both');
  // no time that day: the whole shift, both times needed
  const blank = edRow([]);
  ok(/enter both/.test(C.missedPunchPlan(Object.assign({ raw: blank, board: blank, startT: '06:30', reason: 'x' }, base)).error || ''), 'a blank day needs both');
  p = C.missedPunchPlan(Object.assign({ raw: blank, board: blank, startT: '06:30', endT: '09:30', reason: 'forgot both' }, base));
  ok(!p.error && p.op.action === 'add' && p.op.shift_id === null && p.op.request, 'a whole shift on a blank day: ' + J(p.error || p.op));
  // the toast
  ok(/^Sent to Gianni: /.test(C.punchSavedText(p, { name: 'A B' })) && /^Saved: /.test(C.punchSavedText(p, { admin: true, name: 'A B' })), 'toast words');
});
check('Missed punch: a request waiting for the OK reads Waiting for Gianni, is never Late, and a declined one reads Not approved', () => {
  const w = ED({ times_status: 'pending', needs_ok: true, ok_at: null, created_at: '2026-10-06T10:00:00Z' });
  ok(C.awaitsOk(w) && C.editShownStatus(w, new Set()) === 'approval' && C.EDIT_STATUS_WORDS.approval === 'Waiting for Gianni', 'waiting');
  ok(!C.partLate(w, 'times', '2026-10-09T10:00:00Z'), 'never Late while it waits');
  ok(/^Waiting for Gianni/.test(C.editTip(w, C.TZ, Date.now())), 'the bubble says so');
  const okd = Object.assign({}, w, { ok_at: '2026-10-08T10:00:00Z', ok_by: 'gianni@wizardtrees.com' });
  ok(!C.awaitsOk(okd) && C.editShownStatus(okd, new Set()) === 'pending', 'approved: an ordinary waiting change');
  ok(C.firstEditRun('2026-10-08T10:00:00Z') <= Math.floor(Date.parse('2026-10-09T10:00:00Z') / 1000), 'counts from its OK');
  const no = Object.assign({}, w, { times_status: 'cancelled', cancelled_at: '2026-10-07T10:00:00Z', cancelled_by: 'gianni@wizardtrees.com' });
  ok(C.deniedReq(no) && C.editShownStatus(no, new Set()) === 'denied' && C.EDIT_STATUS_WORDS.denied === 'Not approved', 'declined');
  const sup = Object.assign({}, no, { cancelled_by: 'superseded' });
  ok(C.editShownStatus(sup, new Set()) === 'replaced', 'replaced stays Replaced');
});
check('page: Missed punch button, its form (typable person box, never a <select>), ts_edit_request, and Approve / Decline under Admin > Edits > Waiting for you', () => {
  const src0 = fs.readFileSync(path.join(ROOT, 'timesheets.html'), 'utf8');
  ok(/id="punchBtn" data-act="punch"/.test(src0) && /id="okBtn" data-act="approvals"/.test(src0), 'toolbar buttons');
  ok(/data-pick="who"/.test(appFn('punchBody')) && !/<select/i.test(appFn('punchBody')), 'typable person box');
  ok(/sb\.rpc\('ts_edit_request', \{ p_day_id: raw\.id, p_shift_id: op\.shift_id, p_action: op\.action, p_after: op\.after, p_note: note \|\| null, p_expect: op\.expect \|\| \[\] \}\)/.test(appFn('runEditOp')), 'requests go through ts_edit_request');
  ok(/sb\.rpc\('ts_edit_approve', \{ p_id: id \}\)/.test(appFn('adminApprove')), 'Approve');
  ok(/\['approval', 'Waiting for you'\]/.test(appFn('editsAdminHtml')) && /data-act="adm-e-ok"/.test(appFn('editAdminRow')), 'Waiting for you, with Approve');
  ok(/\.eq\('needs_ok', true\)\.is\('ok_at', null\)\.is\('cancelled_at', null\)/.test(appFn('fetchAwaiting')), 'an admin loads every request waiting');
  if (fs.existsSync(path.join(ROOT, 'supabase', 'ts-edit-approval.sql'))) {
    const sql = fs.readFileSync(path.join(ROOT, 'supabase', 'ts-edit-approval.sql'), 'utf8');
    ok(/where not \(e\.needs_ok and e\.ok_at is null\)/.test(sql) && /waits for an admin to approve it/.test(sql), 'the worker never lists or claims a request before its OK');
  }
});

try {
  const files = ['timesheets.webmanifest', 'timesheets-icon-192.png', 'timesheets-icon-512.png', 'timesheets-apple-touch-icon.png'];
  const tracked = execFileSync('git', ['ls-files', '--', ...files], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('\n').filter(Boolean);
  const missing = files.filter(f => !tracked.includes(f));
  if (missing.length) console.log('\n  NOTE  not in git yet (the page links them; git add them by name with timesheets.html): ' + missing.join(' '));
} catch (e) { /* not a git checkout */ }
console.log(bad ? `\n✗ ${bad} of ${count} check(s) failed, do not push` : `\n✓ all ${count} checks passed`);
process.exit(bad ? 1 : 0);
