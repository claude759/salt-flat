// node tests/ca-labor-check.mjs : run before every push that touches the CA Labor Tracker
// (labor-calculator.html) or labor-billing-core.js. Exit 0 = safe to push. Any FAIL = do not
// push; fix first. Works from any folder (paths resolve from this file).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'labor-calculator.html');
const src = fs.readFileSync(FILE, 'utf8');
let bad = 0; const say = (ok, m) => { console.log((ok ? '  PASS  ' : '  FAIL  ') + m); if (!ok) bad++; };

// 1. the file is whole: a truncated write is the one mistake that takes the whole board down
say(src.length > 150_000 && /<\/html>\s*$/i.test(src), `file is complete (${(src.length / 1024).toFixed(0)} KB, ends with </html>)`);

// 2. every inline script parses, each checked on its own so an error names its script
const scripts = [...src.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-labor-inline-'));
try {
  const errs = [];
  scripts.forEach((code, i) => {
    const f = path.join(tmpDir, `inline-${i + 1}.js`);
    fs.writeFileSync(f, code);
    try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); }
    catch (e) { errs.push(`script ${i + 1}:\n` + String(e.stderr || e.message).split('\n').slice(0, 6).join('\n')); }
  });
  say(scripts.length > 0 && !errs.length, errs.length ? 'inline script syntax error:\n' + errs.join('\n') : `${scripts.length} inline script(s) parse`);
} finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }

// 2b. every LOCAL <script src> exists and parses (the page loads labor-billing-core.js)
const localSrcs = [...src.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(m => m[1]).filter(s => !/^(https?:)?\/\//i.test(s));
for (const s of localSrcs) {
  const f = path.join(ROOT, s.split(/[?#]/)[0]);
  if (!fs.existsSync(f)) { say(false, `script ${s} is missing (the page would load without it)`); continue; }
  try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); say(true, `script ${s} exists and parses`); }
  catch (e) { say(false, `script ${s} syntax error:\n` + String(e.stderr || e.message).split('\n').slice(0, 6).join('\n')); }
}

// 3. every tab has its page, and every page has its tab
const markup = src.replace(/<script[\s\S]*?<\/script>/g, '');   // markup only: code comments show examples
const tabs = [...markup.matchAll(/class="tab[^"]*"[^>]*data-tab="([^"]+)"/g)].map(m => m[1]);
const views = [...markup.matchAll(/<div id="view-([^"]+)"/g)].map(m => m[1]);
const orphanTabs = tabs.filter(t => !views.includes(t)), orphanViews = views.filter(v => !tabs.includes(v));
say(tabs.length && !orphanTabs.length && !orphanViews.length, `tabs ↔ pages match (${tabs.join(', ')})` + (orphanTabs.length ? ` · tab with no view-: ${orphanTabs}` : '') + (orphanViews.length ? ` · view- with no tab: ${orphanViews}` : ''));

// 4. every Reports option has a section, and every section has an option
const selBody = (markup.match(/<select id="reportSel">([\s\S]*?)<\/select>/) || [])[1] || '';
const opts = [...selBody.matchAll(/<option value="([^"]+)"/g)].map(m => m[1]);
const reps = [...new Set([...markup.matchAll(/data-report="([^"]+)"/g)].map(m => m[1]))];
const noSection = opts.filter(o => !reps.includes(o)), noOption = reps.filter(r => !opts.includes(r));
say(opts.length && !noSection.length && !noOption.length, `reports ↔ sections match (${opts.join(', ')})` + (noSection.length ? ` · option with no section: ${noSection}` : '') + (noOption.length ? ` · section with no option: ${noOption}` : ''));

// 5. Gusto-owned keys are read but never written: shiftToTs keeps source/source_id, SHIFT_COL never sends them
const shiftCol = (src.match(/^const SHIFT_COL = \{[\s\S]*?^\};/m) || [''])[0];
const toTs = (src.match(/^function shiftToTs\(x\)\{[\s\S]*?^\}/m) || [''])[0];
say(shiftCol && !/\bsource(_id)?\s*:/.test(shiftCol), 'SHIFT_COL never sends source / source_id');
say(/\bsource\s*:\s*x\.source\b/.test(toTs) && /\bsource_id\s*:\s*x\.source_id\b/.test(toTs), 'shiftToTs keeps source and source_id');

// 5b. Gusto-paid harvest days never reach Norma's pay. Runs the REAL isGustoHarvestShift /
// isGustoDistro / isGustoPaidRow out of the page (brace-matched, as tests/inflight-edit-race.mjs
// does), once with the inline fallback and once with labor-billing-core.js loaded.
function grab(startRe) {
  const m = src.match(startRe);
  if (!m) return null;
  let depth = 0, started = false;
  for (let j = m.index; j < src.length; j++) {
    const c = src[j];
    if (c === '{') { depth++; started = true; }
    else if (c === '}') { depth--; if (started && depth === 0) return src.slice(m.index, j + 1); }
  }
  return null;
}

// Optional display labels never become matching keys, inputs or export names.
{
  const rows = [{ id:'one', roster_id:null, first:'Test', last:'Person' }, { id:'two', first:'Another', last:'Worker' }];
  const labels = [{shift_id:'one', shift_name:'Test Person',display_name:'Test Person (Test <Name>)'}, {roster_id:'r1', display_name:'Roster Name'},
    {roster_id:'two', display_name:'Different Person'}, {shift_id:'two', roster_id:'r1', display_name:'Invalid'}];
  const query = {select(){return this},or(){return this},order(){return this},range(){return {data:labels}}};
  const els = {}, ctx = vm.createContext({sb:{from:()=>query}, shifts:rows, TS_COMPANIES:[], isGustoPaidRow:s=>!!s.gusto,
    document:{getElementById:id=>els[id] ||= {},querySelectorAll:()=>[]},
    tsState:{category:'distro',filter:{employee:'Person Test',preset:'all'}}});
  vm.runInContext([src.match(/^const esc\s*=.*$/m)[0], src.match(/^const tsFullName = .*$/m)[0],
    grab(/^async function fetchTsDisplayNames/m), ...['tsDisplayName','tsDisplayTag','tsGroupDisplayName','renderTsFilters','filteredShifts']
      .map(n=>grab(new RegExp('^function '+n+'[(]', 'm')))].join('\n'), ctx);
  ctx.tsDisplayNames = await ctx.fetchTsDisplayNames();
  say(ctx.tsDisplayName(rows[0]) === labels[0].display_name && ctx.tsDisplayName({...rows[0], roster_id:'r1'}) === 'Roster Name'
    && !ctx.tsDisplayName({...rows[0], first:'Changed'}) && !ctx.tsDisplayName({...rows[0], roster_id:'someone-else'})
    && !ctx.tsDisplayName(rows[1]) && !ctx.tsDisplayName({...rows[0], id:'other', roster_id:null})
    && !ctx.tsGroupDisplayName(rows), 'display labels require an exact roster ID or unlinked shift ID and unchanged name, with no mixed group fallback');
  ctx.renderTsFilters();
  say(els['ts-filters'].innerHTML.includes('value="Person Test" selected>Test Person (Test &lt;Name&gt;)')
    && ctx.filteredShifts().length===1 && ctx.filteredShifts()[0]===rows[0]
    && ctx.tsDisplayTag(labels[0].display_name).includes('&lt;Name&gt;'), 'employee filter keeps its original value and escapes both names');
  ctx.tsDisplayNames.set('roster:r1', {display_name:labels[0].display_name});
  rows.push({id:'linked',roster_id:'r1',first:'Test',last:'Name',gusto:true});
  ctx.renderTsFilters();
  say(els['ts-filters'].innerHTML.includes('value="Person Test" selected>Test Person (Test &lt;Name&gt;) · Crew hours')
    && els['ts-filters'].innerHTML.includes('value="Name Test">Test Person (Test &lt;Name&gt;) · Gusto')
    && ctx.filteredShifts().length===1, 'two filters with the same display name indicate crew or Gusto and keep separate values');
  rows.push({id:'other-day',roster_id:'r1',first:'Test',last:'Name',gusto:false});
  ctx.renderTsFilters();
  say(els['ts-filters'].innerHTML.includes('value="Person Test" selected>Person Test</option>')
    && els['ts-filters'].innerHTML.includes('value="Name Test">Name Test</option>'), 'ambiguous payment groups retain the original names');
  ctx.sb.from = () => { throw Error('unavailable'); };
  say(!(await ctx.fetchTsDisplayNames()).size && !/display_name|displayName/.test(shiftCol+toTs)
    && grab(/^function renderCompare/m).includes('esc(p.displayName || p.name)')
    && grab(/^function cmpSimplifiedHtml/m).includes('tsDisplayTag(p.displayName)')
    && ['renderTsLog','renderHarvestLog'].every(n=>grab(new RegExp('^function '+n+'[(]', 'm')).includes('tsDisplayTag(tsDisplayName(s))')),
    'optional display names reach Combined and both logs without writing a shift or blocking startup');
}

// Posted corrections use the same visible label in Combined (including print) and both shift logs.
{
  const ctx = vm.createContext({
    PERIOD_ANCHOR:'2026-07-04', PERIOD_LEN:14, esc:String, isGustoPaidRow:s=>s.gusto,
  });
  const fns = ['periodStartOf','fPeriodShort','fDayMDY','crewCorrectionMark'];
  vm.runInContext(fns.map(name => grab(new RegExp('^function '+name+'[(]', 'm'))).join('\n')
    + '\n' + src.match(/^const effPeriodStart = .*$/m)[0], ctx);
  const mark = ctx.crewCorrectionMark;
  const carry = {work_date:'2026-11-20', pay_period:'2026-12-05'};
  const regular = {work_date:'2026-12-08', pay_period:null};
  const explicit = mark({...regular, note:'[Missed] [crew pay] private'});
  say(mark(carry).cls==='correction' && mark(carry).html.includes('Worked 11/20/26')
    && [mark(carry), explicit].every(m=>m.html.includes('<b>Correction</b>Pay period<br>Dec 5–18') && !m.html.includes('private')),
    'carried and same-period missed crew shifts show Correction and the assigned period without leaking notes');
  say(!mark(regular).html && !mark({...regular, pay_period:'2026-12-05'}).html
    && !mark({...carry, note:'[Missed review]'}).html && !mark({...regular, note:'[crew pay]'}).html
    && mark({...carry,gusto:true}).cls==='carried',
    'ordinary crew rows, review flags and Gusto rows do not receive a crew correction badge');
  say(['renderCompare','renderTsLog','renderHarvestLog'].every(name=>grab(new RegExp('^function '+name+'[(]', 'm')).includes('crewCorrectionMark(s)'))
    && /@media print[\s\S]*\.cmp-table \.correction-tag b\{[^}]*border:1pt solid #000/.test(src),
    'Combined and both logs render correction badges, with a black outline on paper');
}

// The upload and notes cards share the warning. A past date alone is normal
// during the weekend submission window, and a carry is always opt-in.
{
  const ctx = vm.createContext({
    PERIOD_ANCHOR: '2026-07-04', PERIOD_LEN: 14, crewSubs: {},
    periodWindow: () => ['2026-11-21', '2026-12-04'],
    todayISO: () => '2026-11-21', fPeriodShort: date => date,
  });
  const fns = ['periodStartOf','reviewMissed','reviewPayPeriod','crewPacificClock','crewPeriodRisk','crewReviewWarning','crewLogWarning'];
  vm.runInContext(fns.map(name => grab(new RegExp('^function '+name+'[(]', 'm'))).join('\n')
    + '\n' + src.match(/^const effPeriodStart = .*$/m)[0], ctx);
  const row = { include: true, work_date: '2026-11-20' };
  const rv = { rows: [row, { include: false, work_date: '2026-10-01' }, { include: true, work_date: '2026-11-21' }] };
  const clock = ctx.crewPacificClock;
  ctx.crewPacificClock = () => clock(new Date('2026-11-21T18:59:59Z'));
  say(!ctx.crewReviewWarning(rv) && !ctx.crewLogWarning(row)
    && ctx.crewPeriodRisk('2026-11-07','2026-11-21',clock(new Date('2026-11-21T19:00Z'))) === 'past cutoff'
    && !ctx.crewPeriodRisk('2026-10-24','2026-11-07',clock(new Date('2026-11-07T18:59Z')))
    && ctx.crewPeriodRisk('2026-10-24','2026-11-07',clock(new Date('2026-11-07T19:00Z'))) === 'past cutoff'
    && ctx.crewPeriodRisk('2026-10-10','2026-10-24',clock(new Date('2026-10-24T18:00Z'))) === 'past cutoff',
    'open periods warn at Saturday 11 am Pacific, including across DST, with current and skipped rows ignored');
  ctx.crewSubs['2026-11-07'] = { status: 'submitted' };
  const submitted = ctx.crewReviewWarning(rv);
  ctx.crewSubs['2026-11-07'].status = 'approved';
  const approved = ctx.crewReviewWarning({ rows: [{ include: true }], sheet_date: row.work_date });
  say(/^1 selected shift .*submitted.*Current .*missed last payroll/.test(submitted)
    && /approved/.test(approved) && /choose C/.test(ctx.crewLogWarning(row))
    && /ask payroll/.test(ctx.crewLogWarning({ ...row, category: 'harvest' }))
    && !ctx.crewLogWarning({ ...row, pay_period: '2026-11-21' })
    && !ctx.crewReviewWarning({ ...rv, payTo: 'current' })
    && ctx.reviewPayPeriod(rv.payTo, row.work_date) === null
    && ctx.reviewPayPeriod('current', row.work_date) === '2026-11-21',
    'submitted or approved shifts prompt a check without changing the period or warning again on a carry');
  ctx.crewSubs = null;
  ctx.crewPacificClock = () => clock(new Date('2026-11-28T19:00Z'));
  say(/past/.test(ctx.crewReviewWarning(rv))
    && [grab(/^function drawTsReview/m),grab(/^function drawHarvestReview/m)].every(fn =>
      fn.includes('id="crew-period-warning"') && fn.includes('else updateCrewReviewWarning()'))
    && grab(/^async function addShiftRow/m).includes('crewLogWarning(s)')
    && /if \(f==='work_date' \|\| f==='pay_period'\)\{\s+const warning = crewLogWarning/.test(src),
    'older periods warn even without submission data, on both review cards and manual log adds or edits');
}
{
  const link = {};
  const ctx = vm.createContext({
    crewAlertCount: 0, crewDuplicateCount: 0, crewAlertRequest: 0, document: { getElementById: () => link },
    sb: { rpc: async name => name === 'crew_pay_alerts' ? { data: [{kind:'duplicate'}, {kind:'paper'}, {kind:'late'}] } : { error: true } },
  });
  vm.runInContext(grab(/^async function loadCrewPayAlerts/m) + '\n' + grab(/^function showCrewPayAlerts/m), ctx);
  await ctx.loadCrewPayAlerts();
  const visible = !link.hidden && /1 possible duplicate · 2 missed-hours checks/.test(link.textContent);
  ctx.sb.rpc = async () => ({ data: [] });
  await ctx.loadCrewPayAlerts();
  say(visible && link.hidden && !link.textContent
    && grab(/^function renderCompare/m).includes('href="crew-hours.html#payReview"'),
    'Combined distinguishes duplicate and missed-hours counts and hides empty or unauthorized queues');
}
// Duplicate checks look across periods, include the current upload and keep
// split shifts legal. A server rejection must not trigger a network retry.
{
  const sample = {first:'Alma',last:'Éxample',work_date:'2026-11-09',company:'Portal',team:"Norma's Team",
    clock_in:'09:00',clock_out:'16:00',break_minutes:30,rate:20,include:true};
  const rejects = {message:'crew_duplicate_shift: Shift already exists.', code:'P0001'};
  const q = {insert(){return this}, update(){return this},eq(){return this},select(){return this},single(){return {error:rejects}}};
  const removed = [], notices = [], refresh = [];
  const ctx = vm.createContext({roster:[], shifts:[], sb:{from:()=>q,storage:{from:()=>({remove:ids=>removed.push(...ids)})}},
    myId:'test', shiftSyncBusy:0, crypto:{randomUUID:()=> 'new'}, toast:m=>notices.push(m), queueRefetch:k=>refresh.push(k),
    tasksDirtyNow:()=>false,renderTsLog(){},renderTsFilters(){},renderCombined(){},window:{}});
  const funcs = ['reviewShiftConflicts','showReviewConflicts','guardReviewSave','discardReviewPhoto','shiftIval','fClock','fDayMDY','compareNameMatch',
    'teamForName','isGustoPaidRow','isGustoDistro','isGustoHarvestShift','rosterMatch','insertShift','doSyncShift',
    'markShiftDirty','applyShiftField','tsCalcHours'].map(n=>grab(new RegExp('^(async )?function '+n+'[(]','m')));
  vm.runInContext([shiftCol,src.match(/^const toMin = .*$/m)[0],src.match(/^const tsCalcTotal = .*$/m)[0],...funcs].join('\n'),ctx);
  const check = (...rows) => ctx.reviewShiftConflicts({rows});
  const repeat = {...sample,last:'example',first:' ALMA ',clock_in:'09:00:00',break_minutes:0,roster_id:'r',pay_period:'2026-12-05'};
  const pair = check(sample,repeat);
  say(pair.blocked && pair.flags.size===2 && pair.messages[0].includes('row 1') && !check(sample,{...repeat,include:false}).flags.size,
    'two equivalent lines on one upload stop the save until the repeated line is unchecked or corrected');
  ctx.shifts = [repeat];
  const overlap = check({...sample,clock_in:'14:00',clock_out:'17:00'});
  say(check(sample).blocked && !overlap.blocked && overlap.flags.size===1
    && !check({...sample,clock_in:'16:00',clock_out:'18:00'}).flags.size
    && !check({...sample,work_date:'2026-11-10'}).flags.size && !check({...sample,roster_id:'other'}).flags.size
    && !check({...sample,people:2}).flags.size && !check({...sample,source_id:'gusto-test'}).flags.size
    && check({...sample,category:'distro',worker:'Alma Example',location:'Portal'}).blocked,
    'unlinked OCR matches a linked shift across periods, overlapping times warn, distinct IDs, split shifts, groups and Gusto are excluded');
  const anotherPhoto = r => ctx.reviewShiftConflicts({path:'second.jpg',rows:[r]}).blocked;
  ctx.shifts = [{...repeat,source:'ocr',photo_path:'first.jpg',note:'[crew pay]'}];
  const retagged = {...sample,team:'Gusto Team',roster_id:'r'};
  const repeatAfterRosterChange = anotherPhoto(retagged);
  ctx.shifts = [{...retagged,source:'ocr',photo_path:'first.jpg'}];
  const oppositeOrder = anotherPhoto(sample);
  ctx.shifts = [{...retagged,source:'import',source_id:'gusto-test'}];
  say(repeatAfterRosterChange && oppositeOrder && !anotherPhoto(sample),
    'a second photo of the same shift stops across team changes in either order, without blocking a real Gusto import');
  ctx.shifts = [repeat];
  const row = {...sample}, note = {classList:{toggle(){}}}, btn = {};
  const box = {querySelector:q=>q==='.rv-duplicates'?note:btn,querySelectorAll:()=>[]};
  const review = {rows:[row]};
  ctx.showReviewConflicts(box,review);
  const blocked = btn.disabled && !note.hidden && /saved shift/.test(note.textContent);
  ctx.shifts = [];
  ctx.showReviewConflicts(box,review);
  say(blocked && !btn.disabled && note.hidden, 'review button follows live duplicate status');
  let saves = 0;
  const once = ctx.guardReviewSave(box,review,async()=>{saves++});
  await Promise.all([once(),once()]);
  ctx.shifts = [sample];
  await once();
  say(saves===1 && !btn.inert && !review.saving, 'double taps and newly arrived duplicates never start a second batch');
  ctx.shifts = [];
  await ctx.insertShift(row,row);
  ctx.showReviewConflicts(box,review);
  await ctx.insertShift(sample);
  say(btn.disabled && note.textContent.includes('Shift already exists') && notices[0]==='Shift already exists.',
    'server duplicates stay in the photo review and manual inserts show the reason');
  const edited = {...sample,id:'row',hours:6.5,total:130};
  ctx.applyShiftField(edited,'clock_out','17:00');
  Object.assign(edited,{hours:7.5,total:150});
  await ctx.doSyncShift(edited);
  say(edited.clock_out==='16:00' && edited.total===130 && !edited._dirty.size && refresh[0]==='shifts' && /Edit not saved/.test(notices.at(-1)),
    'a permanent duplicate edit reverts the unpaid preview and refreshes without another PATCH');
  ctx.applyShiftField(edited,'clock_out','17:00');
  const pending = ctx.doSyncShift(edited);
  ctx.applyShiftField(edited,'clock_out','15:00');
  await pending;
  say(edited.clock_out==='15:00' && edited._dirty.has('clock_out'), 'a newer correction survives an earlier duplicate rejection');
  ctx.shifts=[{photo_path:'linked'}];
  for (const rv of [{path:'partial',saveAttempted:true},{path:'linked'},{path:'unused'}]) ctx.discardReviewPhoto(rv);
  say(removed.join(',')==='unused' && ['drawTsReview','drawHarvestReview'].every(n=>{
    const fn = grab(new RegExp('^function '+n+'[(]', 'm'));
    return fn.includes('discardReviewPhoto(rv)') && fn.includes('wireReviewConflicts(box,rv)') && fn.includes('guardReviewSave(box,rv,');
  }),'discard protects evidence after a partial save and both upload paths check again on save');
}
{
  const fns = [/^function isGustoHarvestShift\(s\)\{/m, /^function isGustoDistro\(s\)\{/m, /^function isGustoPaidRow\(s\)\{/m].map(grab);
  if (fns.some(f => !f)) say(false, 'isGustoHarvestShift / isGustoDistro / isGustoPaidRow not found in the page');
  else {
    const gustoHv = { id: 'a', category: 'harvest', source: 'import', source_id: 'gusto-filifera-hv:x', team: "Norma's Team", last: 'Test', first: 'Ana', work_date: '2026-10-20' };
    const sheetHv = { id: 'b', category: 'harvest', source: 'ocr', source_id: null, team: "Norma's Team", last: 'Test', first: 'Ana', work_date: '2026-10-20' };
    const otherImport = { id: 'c', category: 'harvest', source: 'import', source_id: 'deleaf-2026-10-20/x', team: '', last: 'Test', first: 'Ana', work_date: '2026-10-20' };
    // any Gusto import is Gusto-paid, even a packager row on Norma's Team for someone not ticked "Gusto distro"
    const gustoPkg = { id: 'd', category: 'distro', source: 'import', source_id: 'gusto-filifera-pkg:x:2026-10-20', team: "Norma's Team", last: 'Test', first: 'Ana', work_date: '2026-10-20' };
    const run = (withCore) => {
      const ctx = { roster: [], rosterMatch: () => null };
      ctx.window = ctx;
      vm.createContext(ctx);
      if (withCore) vm.runInContext(fs.readFileSync(path.join(ROOT, 'labor-billing-core.js'), 'utf8'), ctx);
      vm.runInContext(fns.join('\n'), ctx);
      return [ctx.isGustoDistro(gustoHv), ctx.isGustoPaidRow(gustoHv), !ctx.isGustoDistro(sheetHv), !ctx.isGustoPaidRow(sheetHv), !ctx.isGustoDistro(otherImport), ctx.isGustoPaidRow(gustoPkg)];
    };
    let inline = [], core = [], err = '';
    try { inline = run(false); core = run(true); } catch (e) { err = String(e && e.message || e); }
    say(!err && inline.length && inline.every(Boolean) && core.every(Boolean),
      "a Gusto Deleaf/Harvest import (source 'import', source_id 'gusto-filifera-hv:x') is Gusto-paid, a sheet row is not (inline fallback and core)"
      + (err ? ': ' + err : (inline.every(Boolean) ? '' : ' · inline ' + inline) + (core.every(Boolean) ? '' : ' · core ' + core)));
    // "[crew pay]": a Gusto person's distro day that Gusto could not take is crew pay; a Gusto import never is
    let crew = [], cerr = '';
    try {
      const ctx = { roster: [{ id: 'rL', last: 'Torres', first: 'Lucero', gusto_distro: true, gusto_distro_from: '2026-09-16' }], rosterMatch: () => null };
      ctx.window = ctx; vm.createContext(ctx); vm.runInContext(fns.join('\n'), ctx);
      const row = (o) => ({ category: 'distro', source: 'ocr', source_id: null, team: "Norma's Team", roster_id: 'rL', last: 'Torres', first: 'Lucero', work_date: '2026-10-19', note: null, ...o });
      crew = [ctx.isGustoPaidRow(row({})), !ctx.isGustoPaidRow(row({ note: '[crew pay] Gusto refused, payroll processed' })),
        ctx.isGustoPaidRow(row({ source: 'import', source_id: 'gusto-filifera-pkg:rL:2026-10-19', note: '[crew pay]' }))];
    } catch (e) { cerr = String(e && e.message || e); }
    say(!cerr && crew.length === 3 && crew.every(Boolean),
      "a Gusto person's distro row marked [crew pay] goes on the crew's list; unmarked rows and Gusto imports stay Gusto-paid" + (cerr ? ': ' + cerr : crew.every(Boolean) ? '' : ' · ' + crew));
  }
  // the inline fallback uses the core's prefix, and every split goes through isGustoPaidRow
  const coreSrc = fs.existsSync(path.join(ROOT, 'labor-billing-core.js')) ? fs.readFileSync(path.join(ROOT, 'labor-billing-core.js'), 'utf8') : '';
  const pre = (coreSrc.match(/GUSTO_HV_PREFIX = '([^']+)'/) || [])[1];
  say(!!pre && (grab(/^function isGustoHarvestShift\(s\)\{/m) || '').includes(`startsWith('${pre}')`), `inline fallback prefix matches the core (${pre || 'not found'})`);
  {
    const model = vm.runInNewContext(grab(/^function postedLaborShifts/m)+'\n'+grab(/^function crewTeamOverride/m)+
      '\n({ postedLaborShifts, crewTeamOverride })', {shiftToTs:x=>x,isGustoPaidRow:x=>x.imported});
    const keep={id:'regular'}, pending={id:'pending',source_id:'gusto-pending:test'}, paid={id:'paid',source_id:'gusto-missed:test'};
    say(model.postedLaborShifts([keep,pending,paid]).map(x=>x.id).join(',')==='regular,paid' &&
        (src.match(/shifts = postedLaborShifts\(/g)||[]).length===2,'unpaid Gusto corrections stay out of normal totals on load and refresh');
    const own={team:"Norma's Team",note:'[crew pay]'};
    say(model.crewTeamOverride([own])===own.team && !model.crewTeamOverride([{...own, imported:true}]) &&
      !model.crewTeamOverride([{...own,note:null}]),'explicit crew pay team survives a later Gusto roster match, imports remain excluded');
  }
  const cmp = grab(/^function renderCompare\(\)\{/m) || '';
  say(/const isGustoRow = s => isGustoPaidRow\(s\);/.test(cmp) && /splitGusto = tsState\.compareView === 'cards' \|\| tsState\.compareView === 'simplified'/.test(cmp),
    "Combined: Norma's Team drops Gusto-paid rows; By person / Simplified put them on a separate Gusto line");
  // Combined > Norma's Team / Gusto Distro: a sheet row overlapping a Gusto row keeps its banner. The
  // pairs are checked against the person's rows from BEFORE the view dropped the other side.
  const before = cmp.indexOf('const rowsBeforeView = new Map(byEmp);'), viewFilter = cmp.indexOf("if (tsState.compareView === 'norma' || tsState.compareView === 'gusto'){");
  say(before > 0 && viewFilter > before && /const fullIds = new Set\(\(fullOf\.get\(base\) \|\| rowsBeforeView\.get\(base\) \|\| list\)/.test(cmp),
    "Combined > Norma's Team keeps the double-pay banner and Keep both for an overlap that crosses a Gusto row");
}

// 5b-2. Distro Hours > By Employee Simplified and its Copy for Google Sheets: a Gusto-paid day never rolls
// into a crew team's row. Runs the REAL renderTsSimplified / copyTsSimplified / tsTotbar from the page in vm
// against a made-up board, with the DOM stubbed.
{
  const names = [/^function isGustoHarvestShift\(s\)\{/m, /^function isGustoDistro\(s\)\{/m, /^function isGustoPaidRow\(s\)\{/m,
    /^function tsDisplayName\(s\)\{/m, /^function tsTotbar\(items\)\{/m, /^function renderTsSimplified\(\)\{/m, /^function copyTsSimplified\(list\)\{/m];
  const fns = names.map(grab);
  if (fns.some(f => !f)) say(false, 'Distro Hours > Simplified: renderTsSimplified / copyTsSimplified / tsTotbar not found in the page');
  else {
    const roster = [
      { id: 'rL', last: 'Torres', first: 'Lucero', team: "Norma's Team", gusto_distro: true, gusto_distro_from: '2026-09-16' },
      { id: 'rE', last: 'Lopez', first: 'Elena', team: "Norma's Team", gusto_distro: false },
    ];
    const d = (o) => ({ category: 'distro', company: 'Filifera', source: 'ocr', source_id: null, note: null, ...o });
    const rows = [
      d({ id: '1', roster_id: 'rL', last: 'Torres', first: 'Lucero', team: "Norma's Team", work_date: '2026-10-11', hours: 8, total: 160 }),   // Gusto-paid (on Gusto since 9/16)
      d({ id: '2', roster_id: 'rL', last: 'Torres', first: 'Lucero', team: "Norma's Team", work_date: '2026-09-10', hours: 5, total: 100 }),   // before 9/16: crew pay
      d({ id: '3', roster_id: 'rE', last: 'Lopez', first: 'Elena', team: "Norma's Team", work_date: '2026-10-11', hours: 6, total: 120 }),
      d({ id: '4', roster_id: null, last: 'Martinez', first: 'Jorge', team: 'Gusto Team', work_date: '2026-10-11', hours: 4.5, total: 90 }),
    ];
    const els = {}; let copied = null;
    const el = (id) => (els[id] ||= { id, innerHTML: '', onclick: null });
    const ctx = {
      roster, rosterMatch: (l, f) => roster.find(r => r.last === l && r.first === f) || null,
      filteredShifts: () => rows.slice(), tsDisplayNames:new Map([['roster:rL',{display_name:'Test Dual Name'}]]),
      tsNum: (n) => (Math.round((+n || 0) * 100) / 100).toFixed(2), tsMoney: (n) => '$' + (+n || 0).toFixed(2),
      hhmmss: (h) => String(h), esc: (s) => String(s ?? ''), toast: () => {},
      document: {
        getElementById: el, body: { appendChild() {} },
        createElement: () => ({ style: {}, value: '', focus() {}, select() {}, remove() {} }),
        execCommand: () => true,
      },
    };
    ctx.window = ctx;
    // the textarea copyTsSimplified fills is what reaches Google Sheets
    ctx.document.body.appendChild = (ta) => { copied = ta; };
    let err = '', lines = [], table = '', totbar = '';
    try {
      vm.createContext(ctx);
      vm.runInContext(fns.join('\n'), ctx);
      ctx.renderTsSimplified();
      table = el('tsTable').innerHTML; totbar = el('ts-totbar').innerHTML;
      el('ts-copysimple').onclick();
      lines = String(copied && copied.value || '').split('\n').filter(Boolean).slice(1).map(l => l.split('\t'));
    } catch (e) { err = String(e && e.message || e); }
    const line = (last, team) => lines.find(c => c[0] === last && c[2] === team);
    const crewLines = lines.filter(c => c[2] !== 'Gusto');
    say((table.match(/Test Dual Name/g)||[]).length===2 && !lines.flat().includes('Test Dual Name')
      && line('Torres','Gusto')?.[6]==='Lucero Torres', 'simplified displays both names on crew and Gusto rows and exports the original names');
    const ok = !err
      && lines.length === 4
      && line('Torres', "Norma's Team")?.[3] === '100.00'   // only her crew day, never the Gusto-paid one
      && line('Torres', 'Gusto')?.[3] === '160.00'
      && line('Lopez', "Norma's Team")?.[3] === '120.00'
      && line('Martinez', 'Gusto')?.[3] === '90.00'
      && crewLines.reduce((a, c) => a + Number(c[3]), 0) === 220
      && (table.match(/<td>Gusto<\/td>/g) || []).length === 2
      && /People<\/div><div class="v">3</.test(totbar)
      && /Already paid by Gusto<\/div><div class="v">\$250\.00/.test(totbar);
    say(ok, "Distro Hours > By Employee Simplified and Copy for Google Sheets put Gusto-paid days on a 'Gusto' row, never under a crew team"
      + (ok ? '' : ': ' + (err || JSON.stringify({ lines, totbar }))));
  }
}

// 5c. the Labor billing report is wired: its Reports option and its section both exist
say(/<select id="reportSel">[\s\S]*?<option value="billing">[\s\S]*?<\/select>/.test(markup)
  && /<section data-report="billing" id="rep-billing"[^>]*>[\s\S]*?<div id="billOut"><\/div>/.test(markup),
  'Reports > Labor billing: option and section (#rep-billing, #billOut) present');

// 5c-2. every company the core bills is offered under "Bill to" (Rio Verde is Olympic on the board), and the
// REAL billing view (sliced out of the page, run in vm with the DOM stubbed) shows Rio Verde days before its
// start date as not billable, bills the ones after it, and copies the rioverde command.
{
  const coreSrc = fs.readFileSync(path.join(ROOT, 'labor-billing-core.js'), 'utf8');
  const coreCtx = {}; vm.runInNewContext(coreSrc, coreCtx);
  const sites = Object.keys(coreCtx.LaborBilling.SITES).sort();
  const coSel = (markup.match(/<select id="billCompany">([\s\S]*?)<\/select>/) || [])[1] || '';
  const offered = [...coSel.matchAll(/<option value="([^"]+)"/g)].map(m => m[1]).sort();
  say(sites.join() === offered.join() && sites.includes('Olympic'),
    `Labor billing "Bill to" offers every company the core bills (${offered.join(', ')}; core ${sites.join(', ')})`);

  const a = src.indexOf('/* ================= Labor billing (Reports) ================='), b = src.indexOf("window.addEventListener('beforeprint'", a);
  const hv = grab(/^function isGustoHarvestShift\(s\)\{/m), dl = grab(/^function applyDeepLink\(\)\{/m);
  if (a < 0 || b < 0 || !hv || !dl) say(false, 'Labor billing view code not found in the page');
  else {
    const els = {}; let copied = '';
    const el = (id) => (els[id] ||= { id, innerHTML: '', value: '', hidden: false, onclick: null, onchange: null, addEventListener() {} });
    const rid = 'r-test';
    const roster = [{ id: rid, last: 'Test', first: 'Ana', gusto_distro: false, aliases: [] }];
    const hvRow = (id, date, total) => ({ id, category: 'harvest', company: 'Olympic', work_date: date, last: 'Test', first: 'Ana', roster_id: rid,
      clock_in: '08:00', clock_out: '12:00', break_minutes: 0, hours: total / 20, rate: 20, total, people: 1, team: 'Gusto Team',
      source: 'import', source_id: `gusto-filifera-hv:${rid}:${date}:olympic`, note: 'Approved in Gusto' });
    const ctx = {
      shifts: [hvRow('1', '2026-10-20', 80), hvRow('2', '2026-10-26', 100)], roster,
      MONTHS: ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], PERIOD_ANCHOR: '2026-07-04', PERIOD_LEN: 14,
      todayISO: () => '2026-11-20', fDate: (iso) => iso, fClock: (t) => t || '', esc: (s) => String(s ?? ''),
      fCents: (n) => '$' + (+n).toFixed(2), fH2: (n) => (+n).toFixed(2), tsFullName: (s) => `${s.first} ${s.last}`,
      toast: () => {}, location: { hash: '' }, isSecureContext: false, navigator: {},
      reportSel: { value: 'billing', options: [{ value: 'billing' }], onchange() {} },
      document: { getElementById: el, querySelector: () => null, body: { classList: { add() {}, remove() {}, toggle() {} }, appendChild(t) { copied = t.value; } },
        createElement: () => ({ style: {}, value: '', focus() {}, select() {}, remove() {} }), execCommand: () => true },
    };
    ctx.window = ctx;
    el('view-reports').hidden = false;
    let err = '', older = '', newer = '';
    try {
      vm.createContext(ctx);
      vm.runInContext(coreSrc, ctx);
      vm.runInContext([hv, src.slice(a, b), dl].join('\n'), ctx);
      ctx.location.hash = '#reports~billing~2026-10-12~rioverde';
      vm.runInContext('applyDeepLink(); renderBilling();', ctx);
      older = el('billOut').innerHTML;
      vm.runInContext("billState.period = '2026-10-24'; renderBilling(); billCopyCommand();", ctx);
      newer = el('billOut').innerHTML;
    } catch (e) { err = String(e && e.message || e); }
    const company = !err && vm.runInContext('billState.company', ctx);
    const ok = !err && company === 'Olympic'
      && /Nothing to bill: every Gusto deleaf \/ harvest day at Rio Verde \(Olympic\)/.test(older) && /Not billable/.test(older) && /\$80\.00/.test(older)
      && !/bill-person/.test(older)
      && /bill-person/.test(newer) && /\$100\.00/.test(newer) && !/class="bill-nb"/.test(newer) && !/Filifera invoice only/.test(newer)   // 2026-11-11: The Maccabiah Group gets a mirror bill now
      && copied === 'node --env-file=.env qbo/labor-billing.mjs --company rioverde --period 2026-10-24';
    say(ok, 'Labor billing > Rio Verde: days before 2026-10-24 show as not billable, later days are billed, the command says --company rioverde'
      + (ok ? '' : ': ' + (err || JSON.stringify({ company, copied, older: older.slice(0, 300), newer: newer.slice(0, 300) }))));
  }
}

// 5e. every packaging task lands in its own Labor/Packaging column at the right weight, and the table's header, cells
// and group lines agree (14g pouch added 2026-12-15)
{
  const cut = (from, to) => { const i = src.indexOf(from), j = src.indexOf(to, i); return i < 0 || j < 0 ? '' : src.slice(i, j); };
  const code = ['const LP_UNIT_COLS', 'const PRODUCTS = ['].map((f, i) => cut(f, ['const PRODUCTS = [', '/* ---- size corrections'][i])).join('\n')
    + cut('const PACK_RE ', 'let rows =') + cut('function productFor(lo)', '/* ================= formatting')
    + cut('function taskRank(lo)', '/* ============ in-app task entry')
    + cut('const TASK_TYPES = [', 'const NONPACK') + cut('function lpColFor(lo)', '// the last imported sheet day');
  let err = '', o = null;
  try {
    o = vm.runInNewContext(code + `;({ cols: LP_UNIT_COLS, all: LP_ALL_COLS.length, types: TASK_TYPES, map: TASK_TYPES.map(t => lpColFor(t.toLowerCase())),
      ranks: TASK_TYPES.map(t => taskRank(t.toLowerCase())), grams: gramsFor('14g pouch packed (rec)'), small: gramsFor('3.5g pouch packed (void)'),
      five: TASK_TYPES.filter(t => t.includes('5pk')).map(t => gramsFor(t.toLowerCase())),
      samples: TASK_TYPES.filter(t => t.includes('budtender')).map(t => gramsFor(t.toLowerCase())),
      day: (d => (lpRecalc(d), d))({ pouch14_pack: 454, pouch14_label: 227 }) })`, {});
  } catch (e) { err = String(e.message); }
  say(!err && JSON.stringify(o.map) === JSON.stringify(o.cols) && o.ranks.every((r, i) => r === i),
    'every task type has its own units column, in the table\'s order' + (err ? ': ' + err : ''));
  say(!err && o.grams === 14 && o.small === 3.5 && o.day.tot_rec_pack === 454 && o.day.lbs_rec_pack === 14 && o.day.lbs_rec_label === 7 && !o.day.tot_void_pack,
    '14g pouches weigh 14 g each and count as rec');
  say(!err && JSON.stringify(o.five) === '[0.7,3.5,3.5]' && JSON.stringify(o.samples) === '[1.5,1.5]',
    'Reports weigh five-pack production by stick, both label stages by pack and all samples at 1.5 g');
  const head = cut('<table id="lpTable">', '</thead>'), [r1, r2] = head.split('</tr>');
  const spans = [...(r1 || '').matchAll(/colspan="(\d+)"/g)].map(m => +m[1]), width = spans.reduce((a, b) => a + b, 0) + 2;
  const ends = spans.reduce((a, n) => [...a, (a.at(-1) || 0) + n], []);
  const css = cut('/* Labor / Packaging pivot */', '#lpTable tr.dayhead td');
  const body = [...css.matchAll(/tbody td:nth-child\((\d+)\)/g)].map(m => +m[1]), sub = [...css.matchAll(/th:nth-child\((\d+)\)/g)].map(m => +m[1]);
  say(!err && width === o.all + 2 && ((r2 || '').match(/<th>/g) || []).length === o.all
    && JSON.stringify(sub) === JSON.stringify(ends) && JSON.stringify(body) === JSON.stringify([1, ...ends.slice(0, -1).map(n => n + 1)])
    && (src.match(new RegExp('colspan="' + width + '"', 'g')) || []).length === 2,
    `Labor/Packaging table: ${width} columns in the header, the rows and the group lines`);
}

// Clocked person-hours are on work dates. Use the page's actual task and shift rules.
{
  const code = [src.match(/^const PACK_RE .+$/m)?.[0], src.match(/^const LABEL_RE .+$/m)?.[0],
    grab(/^function reconcileHours\(/m)].join('\n');
  const task = (date, lo, hours, people) => ({ date, lo, hours, people });
  const tasks = [
    task('2030-01-01', '5pk (.7g) pre-roll produced(rec)', 2, 3),
    task('2030-01-01', '3.5g jar labeled (void)', 1, 2),
    task('2030-01-01', 'general packaging activities', 0.5, 2),
    { ...task('2030-01-01', '3.5g jar packed (rec)', 0, 0), packaged:20 },
    task('2030-01-02', '1.5g budtender samples (packaged)(rec)', 2, 3),
    task('2030-01-03', '', 0, 0),
    task('2030-01-04', '5pk (.7g) pre-roll labeled (pre coa)(rec)', 2, 2),
    task('2030-01-05', '3.5g jar packed (void)', 2, 1)
  ];
  const entries = [
    { work_date:'2030-01-01', category:'distro', hours:8, people:2 },
    { work_date:'2030-01-01', hours:2.125, pay_period:'2030-02-01' },
    { work_date:'2030-01-01', category:'harvest', hours:7 },
    { work_date:'2030-01-02', hours:4 },
    { work_date:'2030-01-03', hours:3 },
    { work_date:'2029-12-31', hours:8 }
  ];
  try {
    const {daily, totals:t, missing} = vm.runInNewContext(code +
      "\nreconcileHours(tasks, entries, '2030-01-01', '2030-01-04')", {tasks, entries});
    say(opts.includes('hours') && t.clocked === 17.125 && t.pack === 12 && t.label === 2 && t.other === 1,
      'Hours reconciliation counts each Distro shift once and multiplies each task by its crew size');
    say(t.gap === 4.125 && t.excess === 2 && daily.length === 4 && daily[1].noTasks && daily[3].zeroTime,
      'Daily gaps and overages stay separate, including clock-only days and units without time');
    say(missing.count === 1 && missing.label === 4 && daily[0].noClock && daily[0].excess == null,
      'Days without timesheets retain task hours separately from the clock comparison');
  } catch (e) { say(false, 'Hours reconciliation failed: ' + e.message); }
}

// 5d. paged loads order by a unique key, so a page boundary cannot skip or repeat a row
const fa = grab(/^async function fetchAll\(table, orderCol\)\{/m) || '';
say(/q = q\.order\(key\)/.test(fa) && /const FETCH_KEY = \{ packaging_notes: 'work_date', packaging_units_days: 'work_date' \};/.test(src),
  'fetchAll pages in a stable order (orderCol, then id or the day key)');

// 6. the regression tests
for (const [t, args] of [['tests/inflight-edit-race.mjs', [FILE]], ['tests/labor-billing-core.test.mjs', []]]) {
  const f = path.join(ROOT, t);
  if (!fs.existsSync(f)) { if (t.includes('inflight')) say(false, t + ' is missing'); else console.log('  skip  ' + t + ' (not present)'); continue; }
  try { execFileSync(process.execPath, [f, ...args], { stdio: 'pipe', cwd: ROOT }); say(true, t); }
  catch (e) { say(false, t + '\n' + (String(e.stdout || '') + String(e.stderr || '')).split('\n').filter(l => /FAIL|Error|assert/i.test(l)).slice(0, 5).join('\n')); }
}
console.log(bad ? `\n✗ ${bad} check(s) failed, do not push` : '\n✓ safe to push');
process.exit(bad ? 1 : 0);
