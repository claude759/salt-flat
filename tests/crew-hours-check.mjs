// Check for the Crew hours page (crew-hours.html), its email schedule (supabase/functions/crew-hours-notify) and its
// SQL (supabase/crew-hours.sql). Run: node tests/crew-hours-check.mjs  (exit 0 = safe to push)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(ROOT, 'crew-hours.html'), 'utf8');
const sql = fs.readFileSync(path.join(ROOT, 'supabase/crew-hours.sql'), 'utf8');
let failed = 0, passed = 0;
function check(name, fn){
  try { const r = fn(); if (r === false) throw new Error('returned false'); passed++; console.log('  PASS  ' + name); }
  catch (e) { failed++; console.log('  FAIL  ' + name + '\n        ' + (e && e.message || e)); }
}
const ok = (c, msg) => { if (!c) throw new Error(msg); };
const eq = (a, b, msg) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(msg + ': got ' + A + ', want ' + B); };

check('page is whole and its script parses', () => {
  ok(src.trimEnd().endsWith('</html>'), 'does not end with </html>');
  const scripts = [...src.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  ok(scripts.length === 1, 'expected one inline script, found ' + scripts.length);
  const tmp = path.join(ROOT, 'tests', '.crew-hours-script.tmp.js');
  fs.writeFileSync(tmp, scripts[0]);
  try { execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' }); }
  finally { fs.unlinkSync(tmp); }
});
check('every pick-list is typable (no <select>), no em dashes', () => {
  ok(!/<select/i.test(src), 'a <select> is on the page (Gianni: every pick-list is typable)');
  ok(!/—|&mdash;/.test(src), 'an em dash is on the page');
  for (const id of ['siteIn', 'periodIn']) ok(new RegExp(`id="${id}" list="`).test(src), id + ' should be an input with a datalist');
});
// the page part (after the model), its functions and constants as written, for the checks that run them
const page = src.slice(src.indexOf('/* END CREW MODEL */'));
const pagePiece = (re, what) => { const m = page.match(re); if (!m) throw new Error('no ' + what + ' on the page'); return m[0]; };
const pageFn = name => pagePiece(new RegExp('^(?:async )?function ' + name + '\\([^)]*\\)\\{(?:[^\\n]*\\}$|[\\s\\S]*?\\n\\})', 'm'), name + '()');
const pageConst = name => pagePiece(new RegExp('^const ' + name + ' = [\\s\\S]*?;$', 'm'), name);
const live = page.slice(0, page.indexOf('/* ---------------- local preview only'));   // the page without its ?demo stand-ins
check('pay is for the crew hours list only (Gianni 2026-12-04: "add pay to this page", then yes to Diana and Norma): read from crew_hours_pay(), never from the board, never worked out on the page', () => {
  ok(/^async function loadPay\(period\)\{\n  if \(!S\.me \|\| !\(S\.me\.can_approve \|\| S\.me\.can_enter\)\)\{ S\.pay = null; S\.payErr = ''; return; \}/m.test(page), 'loadPay must stop for anyone not on the crew hours list, before it asks');
  eq((live.match(/rpc\('crew_hours_pay'/g) || []).length, 1, 'crew_hours_pay is asked in one place (loadPay)');
  ok(/rpc\('crew_hours_pay'/.test(pageFn('loadPay')), 'loadPay asks crew_hours_pay');
  ok(!/\brate\b|\btotal\b/.test(pageConst('ROW_COLS')), 'the board read carries no rate or total');
  ok(!/from\('crew_submissions'\)\.select\('\*'\)/.test(page) && /from\('crew_submissions'\)\.select\('pay_period,status,submitted_by,submitted_at,approved_by,approved_at'\)/.test(page), 'the submissions read leaves out the summary (it carries the period\'s pay)');
  ok(!/\.total\b/.test(live.replace(pageFn('payOf'), '')), 'no total is read on the page except the server\'s, in payOf');
  ok(!/\* *\(?(?:Number\()?(?:r|x|l|p|s)\.rate|\.rate *\*|hours *\* *[a-z(]/i.test(live), 'nothing on the page multiplies hours by a rate');
  ok(/const payOn = \(\) => !!\(S\.me && \(S\.me\.can_approve \|\| S\.me\.can_enter\) && S\.pay && S\.pay\.period === S\.period\);/.test(page), 'pay shows to everyone on the access list, for the period it was read for');
  ok(/\$\{pay \? payCell\(r\) : ''\}/.test(pageFn('renderList')) && /\$\{pay \? '<th class="num hm">Pay<\/th>' : ''\}/.test(pageFn('renderList'))
     && /\$\{pay \? `<div class="mob muted small">\$\{esc\(payText\(r\)\)\}<\/div>` : ''\}/.test(pageFn('renderList')), 'the Pay column (on phones, under the hours) only on the approver\'s page');
  ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'nothing about pay (or anything) is kept in the browser');
});
check('the email the people who enter get (the reminders) carries people and hours, never pay', () => {
  const fn = fs.readFileSync(path.join(ROOT, 'supabase/functions/crew-hours-notify/index.ts'), 'utf8');
  const remind = (fn.match(/async function remind\([\s\S]*?\n}\n/) || [''])[0];
  ok(remind && /sm\.people/.test(remind) && /sm\.hours/.test(remind), 'the reminders read people and hours');
  ok(!/total|money|currency|\$\{?money/i.test(remind), 'a reminder carries pay');
  ok(/recipients\(false\)/.test(remind), 'the reminders go to the people who enter only');
});

const model = src.match(/\/\* CREW MODEL[^\n]*\n([\s\S]*?)\/\* END CREW MODEL \*\//);
const ctx = {}; vm.createContext(ctx);
vm.runInContext(model[1] + '\nthis.CM = CM;', ctx);
const CM = ctx.CM;

check('pay periods: 14 days from Sat 2026-07-04, labels, the period a page opens on, when Submit opens', () => {
  eq(CM.periodStart('2026-11-24'), '2026-11-21', 'periodStart');
  eq(CM.periodStart('2026-11-21'), '2026-11-21', 'first day');
  eq(CM.periodStart('2026-11-20'), '2026-11-07', 'last day of the one before');
  eq(CM.periodEnd('2026-11-21'), '2026-12-04', 'periodEnd');
  eq(CM.periodLabel('2026-11-21'), 'Nov 21 to Dec 4', 'periodLabel');
  eq(CM.dayLabel('2026-12-05'), 'Sat Dec 5', 'dayLabel');
  eq(CM.periodChoices('2026-11-24', 2), ['2026-11-21', '2026-11-07', '2026-10-24'], 'periodChoices');
  eq(CM.defaultPeriod('2026-12-05', {}), '2026-11-21', 'Saturday after the end opens the period just ended');
  eq(CM.defaultPeriod('2026-12-07', {}), '2026-11-21', 'through Monday');
  eq(CM.defaultPeriod('2026-12-08', {}), '2026-12-05', 'then the new one');
  eq(CM.defaultPeriod('2026-12-05', { '2026-11-21': { status: 'submitted' } }), '2026-12-05', 'once submitted, the new one');
  ok(CM.canSubmit('2026-11-21', '2026-12-04') && !CM.canSubmit('2026-11-21', '2026-12-03'), 'Submit opens on the last day');
});
check('times and hours match the database trigger (overnight-safe, lunch taken off, never negative)', () => {
  eq(CM.hours({ clock_in: '08:00', clock_out: '12:30', break_minutes: 0 }), 4.5, '8 to 12:30');
  eq(CM.hours({ clock_in: '07:00', clock_out: '17:55', break_minutes: 30 }), 10.417, 'with lunch');
  eq(CM.hours({ clock_in: '22:00', clock_out: '02:00', break_minutes: 0 }), 4, 'overnight');
  eq(CM.hours({ clock_in: '08:00', clock_out: '08:30', break_minutes: 60 }), 0, 'never negative');
  eq(CM.fmtTime('13:05:00'), '1:05 pm', 'fmtTime');
  eq(CM.fmtTime('08:00'), '8 am', 'fmtTime on the hour');
});
const roster = [
  { id: 'a', last: 'Quincewood', first: 'Tansy', team: "Norma's Team", aliases: ['Tansey', 'Tanzy', 'Tansiana Quincewood Fern'], gusto_distro: true, gusto_distro_from: '2026-10-28' },
  { id: 'b', last: 'Puddlefoot', first: 'Bramble', team: "Norma's Team", aliases: null },
  { id: 'c', last: 'Nettlewhim', first: 'Juniper', team: "Norma's Team", aliases: null },
  { id: 'd', last: 'Thistlewick', first: 'Saffron', team: "Norma's Team", aliases: ['Thistlewik'] },
  { id: 'e', last: 'Larkspur', first: 'Wren', team: "Justin's Team", aliases: null, gusto_distro: true },
];
check('times show in am/pm and typed times read the way the crew writes them (1 to 5 is the afternoon)', () => {
  eq(['07:05', '12:00', '13:00', '17:30', '00:30', ''].map(CM.ampm), ['7:05 am', '12:00 pm', '1:00 pm', '5:30 pm', '12:30 am', '']);
  const N = (t, a) => CM.normTime(t, a);
  eq([N('8'), N('8:30'), N('830'), N('1:30 pm'), N('1:30pm'), N('13:30'), N('12:30'), N('12 am'), N('8 a.m.'), N('17:30:00')],
    ['08:00', '08:30', '08:30', '13:30', '13:30', '13:30', '12:30', '00:00', '08:00', '17:30'], 'the usual ways');
  eq([N('1:00'), N('5:30'), N('6:00'), N('6:00', 13 * 60), N('11:00', 13 * 60), N('7:00 am', 13 * 60)], ['13:00', '17:30', '06:00', '18:00', '23:00', '07:00'], 'no am or pm: 1 to 5 and an out before the in are the afternoon; an am typed stays am');
  eq([N('13 pm'), N('25:00'), N('8:75'), N('noon'), N('')], [null, null, null, null, null], 'not times');
  ok(/value="\$\{esc\(CM\.ampm\(l\.clock_in\)\)\}"/.test(src) && /value="\$\{esc\(CM\.ampm\(l\.clock_out\)\)\}"/.test(src), 'the boxes show am/pm');
  ok(/normTime\(inp\.value, k === 'clock_out' \? CM\.toMin\(l\.clock_in\) : null\)/.test(src) && /clock_in: normTime\(r\.time_in\)/.test(src), 'typed and read times both go through it');
});
check('a name not on the roster offers the closest roster names (Did you mean), never an inactive person', () => {
  const ids = (text, n) => CM.rosterSuggest(roster, text, n).map(p => p.id);
  eq(ids('Bramble Puddlefot')[0], 'b', 'one letter off the last name');
  eq(ids('Tansy Quincewod')[0], 'a', 'one letter off');
  eq(ids('Juniper Nettlewim')[0], 'c', 'one letter off');
  eq(ids('Puddlefoot Brambel')[0], 'b', 'written last name first');
  eq(ids('Saffron Thistlewix')[0], 'd', 'through an alias spelling');
  eq(ids('Zork Qwyx'), [], 'nothing close: no guess');
  eq(ids(''), [], 'empty');
  ok(ids('Juniper Puddlefoot', 1).length === 1, 'at most n');
  eq(CM.rosterSuggest(roster.map(p => Object.assign({}, p, { active: p.id === 'b' ? false : p.active })), 'Bramble Puddlefot', 3).map(p => p.id).includes('b'), false, 'never an inactive person');
  ok(/\$\{!l\.person && l\.name \? sugHTML\(i, l\.name\) : ''\}/.test(src) && /data-sug="\$\{i\}" data-id=/.test(src) && /l\.person = p; l\.newPerson = false; l\.name = personName\(p\);/.test(src), 'shown under an unmatched name; a tap picks that person');
});
check('a person with no last name reads as the first name alone, never "null"', () => {
  eq([CM.full('Kevin', null), CM.full('Kevin', undefined), CM.full(' Kevin ', ''), CM.full('Tansy', 'Quincewood'), CM.full(null, null)],
     ['Kevin', 'Kevin', 'Kevin', 'Tansy Quincewood', ''], 'joined');
  const solo = roster.concat([{ id: 'k', first: 'Kevin', last: null, active: true }]);
  eq(CM.matchTyped(solo, 'Kevin').id, 'k', 'typed first name alone finds them');
  const personName = new Function('CM','S',pageConst('personName')+'\nreturn personName;')(CM,{});
  eq([personName(solo.at(-1)),personName(null)],['Kevin',''],'the picker omits missing names');
  ok(!/\.first \+ ' ' \+|\.last \+ ' ' \+/.test(src), 'no name is glued together by hand');
});
check("names land on the same person as the tracker's rosterMatch, typed either way round", () => {
  eq(CM.rosterMatch(roster, 'Quincewood', 'Tansey').id, 'a', 'alias first name with the same last name');
  eq(CM.rosterMatch(roster, 'Puddlefoot', 'Bramble').id, 'b', 'exact');
  eq(CM.rosterMatch(roster, 'Thistlewik', 'Saffron').id, 'd', 'alias last name');
  eq(CM.rosterMatch(roster, 'Nettlewhim', 'Jasper'), null, 'no guessing');
  eq(CM.matchTyped(roster, 'Bramble Puddlefoot').id, 'b', 'First Last');
  eq(CM.matchTyped(roster, 'puddlefoot bramble').id, 'b', 'Last First, any case');
  eq(CM.matchTyped(roster, 'Tansey Quincewood').id, 'a', 'alias');
});
check("Gusto people: by the roster's Gusto date, or by their Gusto name on the day (aliases, first + last), never by a shared last name alone", () => {
  ok(CM.isGustoPerson(roster[0], '2026-11-24') && !CM.isGustoPerson(roster[0], '2026-10-27'), 'Tansy is on Gusto from 10/28');
  const day = [{ name: 'Tansiana Quincewood Fern', shifts: [{ in: '07:53', out: '12:40' }] }, { name: 'Hazel Puddlefoot Brambleton', shifts: [] }, { name: 'Rowan Nettlewhim', shifts: [] }];
  eq(CM.gustoFor(day, roster[0]).map(g => g.name), ['Tansiana Quincewood Fern'], 'alias');
  eq(CM.gustoFor(day, roster[1]).length, 0, 'Bramble is not Hazel Puddlefoot Brambleton');
  eq(CM.gustoFor(day, roster[2]).length, 0, 'Juniper is not Rowan Nettlewhim');
  eq(CM.gustoFor([{ name: 'Bramble Puddlefoot', shifts: [] }], roster[1]).length, 1, 'first + last');
});
check('a Gusto roster date does not prove a punch, including on an unchecked or all-Gusto sheet', () => {
  const day = '2026-11-24', l = {person:roster[0],include:false,clock_in:'07:00',clock_out:'14:00',break_minutes:30};
  const g = {name:'Tansiana Quincewood Fern',shifts:[]};
  for (const gusto of [[],[g],[{...g,shifts:[{out:'12:00'}]}]]) {
    ok(/No matching punch/.test(CM.gustoIssue(l,{day,gusto})), 'empty day does not verify a Gusto shift');
  }
  ok(/In Gusto that day/.test(CM.gustoIssue(l,{day,gusto:[{...g,shifts:[{in:'07:02',out:'14:00'}]}]})), 'alias with punch');
  eq(CM.paperLines([l, {...l,person:roster[1]}],day),[{roster_id:'a',clock_in:'07:00',clock_out:'14:00',break_minutes:30}],'keep the evidence off crew pay');
  eq(CM.paperLines([l],'2026-10-27'),[], 'skip pre-hire date');
  eq(CM.paperLines([{...l,break_minutes:null}],day)[0].break_minutes,null,'unknown lunch stays unknown');
  eq(CM.paperLines([{...l,break_minutes:0}],day)[0].break_minutes,0,'explicit zero stays zero');
  const save = pageFn('saveSheet');
  ok(save.includes('sh.day !== day') && save.includes('sh.checkErr') && save.indexOf("rpc('crew_record_paper'")>0 &&
     save.indexOf("rpc('crew_record_paper'") < save.indexOf("from('distro_shifts')") && save.includes('else if (made.length)'), 'guard retries, save flags first, no empty insert');
  ok(pageFn('doSubmit').includes('await reviewReminder()') && pageFn('doApprove').includes('await reviewReminder()'), 'fresh review for both decisions');
});
check('first-day checks require a roster start on that date and no sheet line or clock-in, including aliases', () => {
  const hire=roster[0], day=hire.gusto_distro_from, sh={day,lines:[],gusto:[]};
  const list = patch => CM.firstDayChecks([...roster,{...hire,id:'inactive',active:false}], {...sh,...patch}).map(p=>p.id);
  eq(list({}),[hire.id], 'first day');
  for (const patch of [{day:CM.addDays(day,-1)}, {day:CM.addDays(day,1)}, {loading:true}, {checkErr:'offline'},
                       {absent:new Set([hire.id])}, {lines:[{person:hire,include:false}]}]) eq(list(patch),[],'no extra check');
  const g={name:'Tansiana Quincewood Fern',shifts:[{out:'12:00'}]};
  eq(list({gusto:[g]}),[hire.id], 'a record without a clock-in is insufficient');
  eq(list({gusto:[{...g,shifts:[{in:'07:05'}]}]}),[], 'actual clock-in');
});
// Exercise the real reader, date checks, review, and save with synthetic storage and RPCs.
async function sheetChecks(){
  const day='2026-11-30', hire={...roster[0],gusto_distro_from:day}, employee=roster[1];
  const site={key:'olympic',company:'Olympic',label:'Olympic',category:'harvest'};
  const S={site:null,roster:[],subs:{},sitesOff:new Set(),email:'demo'}, uploads=[], paper=[], crew=[], notices=[];
  const card={classList:{add(){},remove(){}},querySelectorAll:()=>[],scrollIntoView(){}};
  const els={dayIn:{value:day,closest:()=>els.entry},entry:{},reviewCard:card,siteIn:{focus(){}},readState:{},nameList:{},
    addLine:{},discard:{},saveSheet:{},viewUpload:{},typeBtn:{}};
  let uploadError=true, reads=0;
  const ctx={CM,S,DEMO:false,$:id=>els[id],todayLA:()=>day,toast:t=>notices.push(t),openPeriod(){},
    crypto:{randomUUID:()=> 'sample'},async shrinkImage(){return {};},
    async readRoster(){return [employee,hire];},async loadDayRows(){return [];},
    async invokeFn(){reads++;return {error:{message:'no text'}};},
    async rpc(name,args){if(name==='crew_record_paper') paper.push(args);return [];},
    sb:{storage:{from:()=>({upload:async path=>{uploads.push(path);return {error:uploadError?{message:'offline'}:null};}})},
        from:()=>({insert:async lines=>{crew.push(...lines);return {};}})}};
  vm.createContext(ctx);
  vm.runInContext([pageConst('normTime'),pageConst('personName'),pageConst('esc'),
    ...['canStartSheet','needSiteDay','readPhoto','startSheet','blankLine','loadSheetContext','showRoster','checkGustoLine',
        'lineCtx','renderReview','sugHTML','answerFirstDay','saveSheet'].map(pageFn),
    pagePiece(/^\$\('typeBtn'\)\.onclick.*$/m,'typeBtn')].join('\n'),ctx);
  await ctx.readPhoto({});
  ok(!S.sheet && !reads && notices[0].includes('No photo is attached'), 'failed upload leaves no imaginary attachment');
  uploadError=false;
  await Promise.all([ctx.readPhoto({}),ctx.readPhoto({})]);
  const sh=S.sheet;
  ok(uploads.length===2 && reads===1 && sh.path==='sample.jpg' && sh.typedPhoto && card.innerHTML.includes('View sheet'),
     'one upload for two taps, saved photo survives OCR failure');
  S.site=site; await ctx.loadSheetContext();
  els.typeBtn.onclick(); await ctx.readPhoto({});
  ok(S.sheet===sh && uploads.length===2 && sh.lines[0].break_minutes===null, 'opening the form again keeps the photo and unknown lunch');
  ok(card.innerHTML.includes('Add for review') && card.innerHTML.includes('Not on this sheet'), 'fresh roster checked');
  Object.assign(sh.lines[0],{name:'Bramble Puddlefoot',person:employee,clock_in:'07:00',clock_out:'15:00',break_minutes:30});
  await ctx.saveSheet();
  eq([crew.length,paper.length],[0,0], 'unanswered first-day check blocks save');
  ctx.answerFirstDay(sh,hire.id,false);
  ok(!CM.firstDayChecks(S.roster,sh).length && !CM.paperLines(sh.lines,day).length, 'absence creates no hours or evidence');
  S.site={...site,key:'portal',company:'Portal'};
  await ctx.loadSheetContext();
  eq(CM.firstDayChecks(S.roster,sh).length,1, 'new site asks independently');
  S.site=site; await ctx.loadSheetContext();
  ctx.answerFirstDay(sh,hire.id,true); ctx.answerFirstDay(sh,hire.id,true);
  eq([sh.lines.length,sh.lines[1].include,sh.lines[1].autoExcluded],[2,false,true],'review never duplicates or pays the person');
  sh.lines[1].clock_in='07:00';
  await Promise.all([ctx.saveSheet(),ctx.saveSheet()]);
  eq(paper,[{p_day:day,p_site:'Olympic',p_photo:'sample.jpg',p_lines:[{roster_id:hire.id,clock_in:'07:00',clock_out:null,break_minutes:null}]}],
     'unknown end and lunch preserved in evidence');
  eq(crew.map(r=>[r.roster_id,r.photo_path]),[[employee.id,'sample.jpg']],'only crew paid with photo attached');
  await ctx.startSheet(null,[]);
  ctx.answerFirstDay(S.sheet,hire.id,true);
  ok(card.innerHTML.includes('Save for Gusto review') && !card.innerHTML.includes('Save 0 crew lines'), 'Gusto-only hand entry offers a review');
  await ctx.saveSheet();
  eq([paper.length,crew.length,paper[1].p_lines[0].clock_in,paper[1].p_lines[0].break_minutes],[2,1,null,null],
     'a review with unknown times never inserts a crew shift');
  let release;
  ctx.readRoster=()=>new Promise(resolve=>{release=resolve;});
  const old=ctx.startSheet(null,[]);
  els.dayIn.value=CM.addDays(day,-1); ctx.readRoster=async()=>[employee];
  await ctx.loadSheetContext(); release([hire]); await old;
  eq([S.sheet.day,S.roster[0].id],[CM.addDays(day,-1),employee.id],'older lookup cannot restore a stale day or roster');
}
const sheetError = await sheetChecks().catch(e=>e);
check('failed photo read, manual fallback, scoped first-day review, and concurrent attempts',()=>{if (sheetError) throw sheetError;});
check('what stops a line and what only warns', () => {
  const base = { day: '2026-11-24', today: '2026-11-28', gusto: [], existing: [], others: [] };
  const L = o => Object.assign({ include: true, name: 'Bramble Puddlefoot', person: roster[1], clock_in: '08:00', clock_out: '12:30', break_minutes: 0 }, o);
  const stops = (l, c) => CM.lineIssues(l, Object.assign({}, base, c)).filter(x => x.level === 'stop').map(x => x.text);
  const warns = (l, c) => CM.lineIssues(l, Object.assign({}, base, c)).filter(x => x.level === 'warn').map(x => x.text);
  eq(stops(L({})), [], 'a clean line');
  ok(stops(L({ clock_out: '' })).some(t => /No time out/.test(t)), 'no time out');
  ok(stops(L({ break_minutes: null })).some(t => /Lunch couldn/.test(t)), 'an unreadable lunch is never saved as 0');
  ok(stops(L({ person: null, name: 'Pip Wobblethorn' })).some(t => /Not on the roster/.test(t)), 'unknown name');
  eq(stops(L({ person: null, name: 'Pip Wobblethorn', newPerson: true, last: 'Wobblethorn', first: 'Pip' })), [], 'unless ticked New person');
  ok(stops(L({ person: roster[0], name: 'Tansy Quincewood' })).some(t => /On Gusto since Oct 28/.test(t)), "a Gusto person's day isn't crew pay");
  ok(stops(L({}), { gusto: [{ name: 'Bramble Puddlefoot', shifts: [{ in: '08:03', out: '12:02' }] }] }).some(t => /In Gusto that day as Bramble Puddlefoot \(8:03 am to 12:02 pm\)/.test(t)), 'in Gusto that day');
  ok(stops(L({}), { existing: [{ roster_id: 'b', clock_in: '07:00:00', clock_out: '09:00:00', company: 'Imperial' }] }).some(t => /Already on the board 7 am to 9 am at Imperial/.test(t)), 'overlaps a saved row');
  eq(stops(L({}), { existing: [{ roster_id: 'b', clock_in: '13:00:00', clock_out: '17:20:00', company: 'Slane' }] }), [], 'the afternoon at another site is fine');
  const a = L({}), b = L({ clock_in: '09:00' });
  ok(stops(a, { others: [a, b] }).some(t => /twice/.test(t)), 'twice on the sheet');
  ok(stops(L({}), { day: '2026-11-29' }).some(t => /hasn/.test(t)), 'a future day');
  ok(warns(L({ clock_in: '07:00', clock_out: '17:55' })).some(t => /no lunch/.test(t)), 'over 6 hours with no lunch');
  ok(warns(L({ clock_in: '05:00', clock_out: '18:00', break_minutes: 30 })).some(t => /Over 12/.test(t)), 'over 12 hours');
});
check('overlap checks use work dates and real IDs, with a full name fallback and a namesake warning', () => {
  const a = { id:'a', roster_id:'b', first:'Bramble',last:'Puddlefoot', work_date:'2026-12-08', clock_in:'10:10:00',clock_out:'17:45:00', company:'Portal' };
  const other = o => CM.shiftConflict(a, {...a,id:'b', ...o});
  eq(other({company:'Slane',pay_period:'2026-12-19',clock_in:'10:10',break_minutes:60}), 'duplicate', 'same times even if site, lunch or pay period differs');
  eq(other({roster_id:null,first:'BRÁMBLE',last:'  Puddlefoot  '}), 'duplicate', 'unlinked manual row');
  eq(other({roster_id:'other'}),'namesake','different IDs');
  eq(other({first:'Alias', clock_out:'16:45'}),'overlap','same roster ID');
  for (const patch of [{id:'a'}, {people:3}, {clock_in:'17:45',clock_out:'20:15'}, {clock_out:''},
    {work_date:'2026-12-09'}, {roster_id:null,last:null}, {roster_id:'other',first:'Someone'}]){
    eq(other(patch),'','valid split, incomplete or unrelated row '+JSON.stringify(patch));
  }
  const l = {person:roster[1],clock_in:a.clock_in,clock_out:a.clock_out,break_minutes:30};
  const b = {...l,person:{...l.person,id:'different'}};
  ok(CM.lineIssues(l,{others:[l,b]}).some(x=>x.namesake && x.level==='warn'), 'different records require review');
  ok(!CM.shiftIssue(l,[{...l,include:false}],true), 'unchecked duplicate stays out of the batch');
  eq(CM.shiftIssue(l,[b,a]).level,'stop','a namesake does not mask an exact duplicate');
});

// Exercise the real save and edit paths without a server or any submitted periods.
async function tryShiftWrite(mode){
  const day='2026-12-08', person=roster[1], row={id:'one',work_date:day,roster_id:person.id,first:person.first,last:person.last,
    clock_in:'08:00',clock_out:'12:30',break_minutes:0,company:'Portal'};
  const line={name:'Bramble Puddlefoot',person,include:true,clock_in:'08:00',clock_out:'12:30',break_minutes:0};
  const sh={day,lines:[line],existing:[],gusto:[]}, S={roster,rows:[row],sheet:sh,site:{key:'portal',company:'Portal'},subs:{},sitesOff:new Set(),email:'test'};
  const els={dayIn:{value:day,closest:()=>els.entry},entry:{},reviewCard:{},saveSheet:{}}, messages=[], writes=[];
  const prompts=['8 am','12:30 pm','0'];
  let sequence=0;
  const ctx={CM,S,DEMO:false,$:id=>els[id],todayLA:()=>day,toast:t=>messages.push(t),renderReview(){},openPeriod(){},
    crypto:{randomUUID:()=> 'new'+(++sequence)},prompt:()=>prompts.shift(),confirm:()=>false,
    async loadSheetContext(){sh.existing=await ctx.loadDayRows(day);},
    async loadDayRows(){
      if (mode==='failed') throw Error('offline');
      if (mode==='edit') return [row,{...row,id:'two'}];
      if (mode==='namesake') return [{...row,roster_id:'different'}];
      if (mode==='retry' || mode==='double') return [];
      return [row];
    },
    sb:{from:()=>({insert:async batch=>{
      writes.push(...batch);
      if (mode==='retry' && writes.length===1) throw Error('connection dropped');
      return {};
    },update:v=>({eq:async()=>{writes.push(v);return {};}})})}};
  vm.createContext(ctx);
  vm.runInContext([pageConst('normTime'),...['friendlyError','lineCtx','saveSheet','editRow'].map(pageFn)].join('\n'), ctx);
  if (mode.startsWith('edit')) await ctx.editRow(row.id);
  else await Promise.all([ctx.saveSheet(),ctx.saveSheet()]);
  if (mode==='retry') await ctx.saveSheet();
  return {writes,messages,sh,els};
}
const [staleSave, failedSave, twoTaps, sameNameSave, blockedEdit, ownEdit, retrySave] =
  await Promise.all(['stale','failed','double','namesake','edit','editOwn','retry'].map(tryShiftWrite));
check('Save rechecks the board after review, fails closed, handles a double tap and releases the form', () => {
  eq([staleSave,failedSave,twoTaps,sameNameSave].map(x=>x.writes.length),[0,0,1,0],'only one valid write');
  eq(retrySave.writes.map(r=>r.id),['new1','new1'],'reuse the original shift ID if the response was lost');
  ok(staleSave.sh.existing.length===1 && failedSave.sh.checkErr, 'show the new conflict or offer Retry');
  for (const t of [staleSave, failedSave, twoTaps, sameNameSave])
    ok(!t.sh.saving && !t.els.entry.inert && !t.els.reviewCard.inert, 'no stuck form');
  const friendly = new Function(pageFn('friendlyError')+'\nreturn friendlyError;')();
  ok(friendly('crew_duplicate_shift: detail').startsWith('Duplicate shift.'), 'understandable server rejection');
});
check('Change checks other shifts before updating and excludes the line being edited', () => {
  eq([blockedEdit.writes.length, ownEdit.writes.length],[0,1],'only own line can be saved');
  ok(blockedEdit.messages.some(t=>t.includes('Duplicate shift.')), 'clear edit warning');
});
check("crew rows are the tracker's Norma's Team crew pay, the same rule as crew-hours.sql's crew_row_is_crew", () => {
  const r = o => Object.assign({ team: "Norma's Team", category: 'harvest', work_date: '2026-11-24', roster_id: 'b' }, o);
  ok(CM.isCrewRow(r({}), roster), 'a sheet harvest row');
  ok(!CM.isCrewRow(r({ source_id: 'gusto-filifera-hv:x' }), roster), 'a Gusto harvest import');
  ok(!CM.isCrewRow(r({ team: 'Gusto Team' }), roster), 'Gusto Team');
  ok(!CM.isCrewRow(r({ category: 'distro', roster_id: 'a' }), roster), "a Gusto person's distro day");
  ok(CM.isCrewRow(r({ category: 'distro', roster_id: 'a', work_date: '2026-10-27' }), roster), 'before Gusto');
  ok(CM.isCrewRow(r({ category: 'distro', roster_id: 'a', note: 'x [crew pay]' }), roster), '[crew pay]');
  ok(!CM.isCrewRow(r({ team: "Justin's Team", category: 'distro', roster_id: 'e' }), roster), "Justin's Team");
  eq(CM.rowPeriod({ work_date: '2026-11-19', pay_period: '2026-11-21' }), '2026-11-21', 'a missed day pays with its pay_period');
  for (const t of [/ilike 'norma%'/, /!~ '\^gusto-'/, /!~\* 'gusto'/, /= 'harvest'/, /\\\[crew pay\\\]/, /gusto_distro_from is null or r\.work_date >= e\.gusto_distro_from/])
    ok(t.test(sql), 'crew-hours.sql crew_row_is_crew lost ' + t);
});
check('pickFrom: the exact entry in any case, else the one entry that holds the text', () => {
  const list = ['25th St (Filifera)', '23rd St (Slane)', '25th St distro (packing)'];
  eq(CM.pickFrom(list, '23rd'), '23rd St (Slane)', 'one hit');
  eq(CM.pickFrom(list, '25th'), null, 'two hits: refused');
  eq(CM.pickFrom(list, '25TH ST (FILIFERA)'), '25th St (Filifera)', 'exact, any case');
  eq(CM.pickFrom(list, 'Olympic'), null, 'none');
});
// the page's own sites, as written on the page
const sitesCtx = {}; vm.createContext(sitesCtx);
vm.runInContext(pageConst('SITES') + '\n' + pageConst('SITE_OF_COMPANY') + '\nthis.SITES = SITES; this.SOC = SITE_OF_COMPANY;', sitesCtx);
const siteFn = r => CM.siteOf(r, sitesCtx.SITES, sitesCtx.SOC);
check('money and sites as the page shows them: dollars to the cent like the tracker, the sites in the page\'s own order', () => {
  eq([0, 1234.5, 212.342, 0.1 + 0.2, 26, null, '', NaN].map(n => CM.fmtPay(n)), ['$0.00', '$1,234.50', '$212.34', '$0.30', '$26.00', '', '', ''], 'fmtPay');
  const at = (company, category) => siteFn({ company, category });
  eq([at('Filifera', 'harvest'), at('Slane', 'harvest'), at('Imperial', 'harvest'), at('Olympic', 'harvest'), at('Filifera', 'distro'), at('Portal', 'distro')].map(s => s.rank + ' ' + s.label),
    ['0 25th St (Filifera)', '1 23rd St (Slane)', '2 15th St (Imperial)', '3 Olympic', '4 25th St distro (packing)', '5 Portal (packing)'], 'the page\'s sites in its order');
  eq(at('Slane', 'distro').label, '23rd St (Slane)', 'a distro line away from Filifera is its company\'s site, as the list always named it');
  eq([at('Acme', 'harvest').rank, at('Acme', 'harvest').label, at(null, 'harvest').label], [6, 'Acme', ''], 'a company the page doesn\'t list comes after, by its own name');
  eq(CM.paySum([{ t: 160 }, { t: 212.34 }, { t: null }, { t: 0.1 }, { t: 0.2 }], r => r.t), { pay: 372.64, unpriced: 1 }, 'pay added in cents; a line with none is counted apart');
});
const L = (id, work_date, company, category, clock_in, last, hours) => ({ id, work_date, company, category, clock_in, last, first: 'Test', hours });
const lines = [
  L('a', '2026-11-22', 'Slane', 'harvest', '08:00:00', 'Bee', 4.5), L('b', '2026-11-21', 'Portal', 'distro', '07:00:00', 'Ant', 8),
  L('c', '2026-11-21', 'Filifera', 'harvest', '09:00:00', 'Cat', 3.25), L('d', '2026-11-22', 'Filifera', 'distro', '08:00:00', 'Dog', 8),
  L('e', '2026-11-21', 'Slane', 'harvest', '06:00:00', 'Eel', 2), L('f', '2026-11-23', 'Filifera', 'harvest', '07:30:00', 'Fox', 6),
  L('g', '2026-11-21', 'Filifera', 'harvest', '07:00:00', 'Gnu', 5),
];
const linePay = { a: 90, b: 160, c: 65, d: 160, e: 40, f: 120, g: 100 };
check('By day | By location (Gianni 2026-12-04: "an ability to sort by location"): the groups, their order, and each group\'s lines, hours and pay', () => {
  const byDay = CM.groupLines(lines, 'day', siteFn, r => linePay[r.id]);
  eq(byDay.map(g => g.label + ': ' + g.rows.map(r => r.id).join('')), ['Sat Nov 21: gcbe', 'Sun Nov 22: da', 'Mon Nov 23: f'], 'by day: each day in order, its lines by company then time in (as the list always was)');
  eq(byDay.map(g => [g.lines, g.hours, g.pay, g.unpriced]), [[4, 18.25, 365, 0], [2, 12.5, 250, 0], [1, 6, 120, 0]], 'each day\'s lines, hours and pay');
  const bySite = CM.groupLines(lines, 'site', siteFn, r => linePay[r.id]);
  eq(bySite.map(g => g.label + ': ' + g.rows.map(r => r.id).join('')), ['25th St (Filifera): gcf', '23rd St (Slane): ea', '25th St distro (packing): d', 'Portal (packing): b'],
    'by location: each site in the page\'s order, its lines by day then time in');
  eq(bySite.map(g => [g.lines, g.hours, g.pay]), [[3, 14.25, 285], [2, 6.5, 130], [1, 8, 160], [1, 8, 160]], 'each site\'s lines, hours and pay');
  const sum = gs => [gs.reduce((t, g) => t + g.lines, 0), gs.reduce((t, g) => t + g.hours, 0), gs.reduce((t, g) => t + g.pay, 0)];
  eq(sum(bySite), sum(byDay), 'both ways hold every line once');
  const part = CM.groupLines(lines, 'site', siteFn, r => r.id === 'f' ? null : linePay[r.id]);
  eq([part[0].pay, part[0].unpriced], [165, 1], 'a line with no pay yet is counted apart, never as $0');
  ok(CM.groupLines(lines, 'day', siteFn).every(g => g.pay === null && g.unpriced === 0), 'no pay at all without the server\'s figures');
  const tie = CM.groupLines([L('x', '2026-11-21', 'Slane', 'harvest', '08:00:00', 'Zed', 1), L('y', '2026-11-21', 'Slane', 'harvest', '08:00:00', 'Abe', 1)], 'site', siteFn);
  eq(tie[0].rows.map(r => r.id).join(''), 'yx', 'the same site, day and time in: by name');
  eq(CM.groupLines([], 'site', siteFn), [], 'no lines, no groups');
});
check('facility bubbles (Gianni 2026-12-04: "facility bubbles like the packaging app so i can select all or multiple"): one per facility the lines are at, in the page\'s order with its lines, and the lines of the facilities still on', () => {
  const more = lines.concat([L('h', '2026-11-22', 'Zed Farms', 'harvest', '09:00:00', 'Hen', 2), L('i', '2026-11-23', null, 'harvest', '10:00:00', 'Ibis', 1),
    L('j', '2026-11-21', 'Acme', 'distro', '08:00:00', 'Jay', 3), L('k', '2026-11-23', 'Acme', 'harvest', '08:00:00', 'Kit', 1)]);
  eq(CM.siteChoices(more, siteFn).map(c => [c.key, c.label, c.rank, c.lines]), [['25th', '25th St (Filifera)', 0, 3], ['23rd', '23rd St (Slane)', 1, 2],
    ['25th-distro', '25th St distro (packing)', 4, 1], ['portal', 'Portal (packing)', 5, 1], ['co:', 'No site', 6, 1], ['co:Acme', 'Acme', 6, 2], ['co:Zed Farms', 'Zed Farms', 6, 1]],
    'the page\'s sites in its order (SITES), each with its lines, then a company it doesn\'t list, by name; a line with no company is at No site');
  eq(CM.siteChoices(more, siteFn).map(c => c.key), CM.groupLines(more, 'site', siteFn).map(g => g.key), 'the same facilities in the same order as By location (25th St and its distro are two)');
  eq(CM.siteChoices([], siteFn), [], 'no lines, no facilities');
  const ids = off => CM.onSites(lines, siteFn, new Set(off)).map(r => r.id).join('');
  eq([ids([]), ids(['23rd']), ids(['23rd', '25th']), ids(['25th', '23rd', '25th-distro', 'portal']), ids(['olympic'])], ['abcdefg', 'bcdfg', 'bd', '', 'abcdefg'],
    'none off: every line; one or two off: the others\' lines; every one off: none; a facility with no lines changes nothing');
  eq([CM.payWords({ pay: 372.34, unpriced: 0 }), CM.payWords({ pay: 160, unpriced: 1 }), CM.payWords({ pay: 0, unpriced: 2 })],
    ['$372.34', 'pay not known for 1 line', 'pay not known for 2 lines'], 'pay over lines in words: the figure, or how many have none (never a short figure)');
});
// the status box and the list as each account sees them, drawn by the page's own functions with a stand-in for the document.
// As in a document, setting a stand-in's HTML makes new elements: querySelectorAll('[data-x]') gives the buttons in it (their
// data- attributes as the dataset), the same ones until the next draw, so a check can press one the way the page wired it:
// press('site', '23rd') runs its onclick as a click and gives the list after, press('site', '23rd', 'key') as Enter or Space
// (detail 0). focused() is the dataset of the element last given the focus, while it is one of the list's as drawn now.
const unEsc = s => s.replace(/&quot;|&#39;|&lt;|&gt;|&amp;/g, c => ({ '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' }[c]));
const dataOf = tag => Object.fromEntries([...tag.matchAll(/\sdata-([a-z]+)(?:="([^"]*)")?/g)].map(m => [m[1], m[2] == null ? '' : unEsc(m[2])]));
function drawPage(S, today){
  let focused = null;
  const els = {}, el = () => {
    let html = '';
    const o = { onclick: null, found: {}, classList: {toggle(){}},
      get innerHTML(){ return html; },
      set innerHTML(v){ html = v; o.found = {}; },
      querySelectorAll(sel){
        const a = (/^\[data-([a-z]+)\]$/.exec(sel) || [])[1];
        if (!a) return [];
        if (!o.found[a]) o.found[a] = [...html.matchAll(new RegExp('<[a-z]+\\b[^>]*\\sdata-' + a + '(?=[=\\s>])[^>]*>', 'g'))]
          .map(m => ({ dataset: dataOf(m[0]), onclick: null, focus(){ focused = this; } }));
        return o.found[a];
      } };
    return o;
  };
  const ctx = { $: id => els[id] || (els[id] = el()), todayLA: () => today, doSubmit(){}, doApprove(){}, doReopen(){}, S };
  vm.createContext(ctx);
  vm.runInContext(model[1], ctx);
  vm.runInContext(['SITES', 'SITE_OF_COMPANY', 'esc', 'LIST_BY', 'payOn', 'locked', 'fmtWhen', 'firstName'].map(pageConst)
    .concat(['payOf', 'payText', 'payCell', 'siteInfo', 'siteLabel', 'facsHTML', 'renderList', 'renderCorrections', 'renderStatus'].map(pageFn)).join('\n'), ctx);
  vm.runInContext('renderStatus(); renderCorrections(); renderList();', ctx);
  const press = (a, v, key) => {
    const b = (els.listCard.found[a] || []).find(x => v == null || x.dataset[a] === v);
    if (!b || typeof b.onclick !== 'function') throw new Error('no ' + a + (v == null ? '' : ' ' + v) + ' button to press');
    b.onclick({ detail: key ? 0 : 1 });
    return els.listCard.innerHTML;
  };
  const focusedNow = () => focused && Object.values(els.listCard.found).some(f => f.includes(focused)) ? focused.dataset : null;
  return { status: els.statusCard.innerHTML, corrections: els.corrections.innerHTML, list: els.listCard.innerHTML, S, press, focused: focusedNow };
}
const P = '2026-11-21';
const shown = [
  { id: 'r1', work_date: '2026-11-21', company: 'Slane', category: 'harvest', team: "Norma's Team", first: 'Test', last: 'One', clock_in: '08:00:00', clock_out: '12:30:00', break_minutes: 0, hours: 4.5, photo_path: 'x.jpg' },
  { id: 'r2', work_date: '2026-11-22', company: 'Filifera', category: 'distro', team: "Norma's Team", first: 'Test', last: 'Two', clock_in: '08:00:00', clock_out: '16:30:00', break_minutes: 30, hours: 8, photo_path: null },
  { id: 'r3', work_date: '2026-11-21', company: 'Imperial', category: 'harvest', team: "Norma's Team", first: 'Test', last: 'Three', clock_in: '07:00:00', clock_out: '15:10:00', break_minutes: 0, hours: 8.167, photo_path: 'x.jpg' },
];
const paid = new Map([['r1', { id: 'r1', rate: 20, people: 1, total: 90 }], ['r2', { id: 'r2', rate: 20, people: 1, total: 160 }], ['r3', { id: 'r3', rate: 26, people: 1, total: 212.34 }]]);
const ENTER = { can_enter: true, can_approve: false }, APPROVE = { can_enter: true, can_approve: true };
const view = o => drawPage(Object.assign({ period: P, rows: shown, subs: {}, listBy: 'day', sitesOff: new Set(), pay: null, payErr: '' }, o), '2026-12-04');
const heads = html => [...html.matchAll(/<h3>([^<]+) <span class="muted small">· ([^<]+)<\/span><\/h3>/g)].map(m => m[1] + ' · ' + m[2]);
check('the people who only enter (Diana, Norma) see the pay too (Gianni 2026-12-04: yes), both ways; with no pay read, hours alone', () => {
  for (const listBy of ['day', 'site']){
    const v = view({ me: ENTER, listBy });
    ok(!/\$/.test(v.status + v.list) && /<b>20\.67<\/b>hours/.test(v.status), 'before their pay read comes back: hours only (' + listBy + ')');
    const w = view({ me: ENTER, listBy, pay: { period: P, rows: paid } });
    ok(/<b>\$462\.34<\/b>pay/.test(w.status) && /\$212\.34/.test(w.list), 'with it: the period\'s pay and each line\'s (' + listBy + ')');
  }
  eq(heads(view({ me: ENTER, listBy: 'site', pay: { period: P, rows: paid } }).list), ['23rd St (Slane) · 1 line · 4.5 h · $90.00', '15th St (Imperial) · 1 line · 8.17 h · $212.34', '25th St distro (packing) · 1 line · 8 h · $160.00'], 'by location for them: lines, hours and pay');
  const none = view({ me: { can_enter: false, can_approve: false }, pay: { period: P, rows: paid } });
  ok(!/\$/.test(none.status + none.list), 'an account not on the list never shows pay, even if it were in the page');
});
check('the approver sees each line\'s pay, each group\'s pay and the period\'s, by day and by location', () => {
  const v = view({ me: APPROVE, pay: { period: P, rows: paid } });
  ok(/<b>20\.67<\/b>hours<\/span><span><b>\$462\.34<\/b>pay<\/span>/.test(v.status), 'the period\'s pay beside its hours in the top box');
  ok(/<th class="num">Hours<\/th><th class="num hm">Pay<\/th>/.test(v.list) && /<td class="num hm" title="8\.17 h at \$26\.00 an hour">\$212\.34<\/td>/.test(v.list), 'a Pay column: each line\'s figure, its hours and rate in the tooltip');
  ok(/<td class="num">8\.17<div class="mob muted small">\$212\.34<\/div><\/td>/.test(v.list), 'on phones the line\'s pay sits under its hours, so the row still fits');
  eq(heads(v.list), ['Sat Nov 21 · 2 lines · 12.67 h · $302.34', 'Sun Nov 22 · 1 line · 8 h · $160.00'], 'each day\'s lines, hours and pay');
  ok(/data-by="day" aria-pressed="true">By day<\/button><button type="button" data-by="site" aria-pressed="false">By location/.test(v.list), 'By day is the default, pressed');
  const s = view({ me: APPROVE, pay: { period: P, rows: paid }, listBy: 'site' });
  eq(heads(s.list), ['23rd St (Slane) · 1 line · 4.5 h · $90.00', '15th St (Imperial) · 1 line · 8.17 h · $212.34', '25th St distro (packing) · 1 line · 8 h · $160.00'], 'by location: each site in the page\'s order with its lines, hours and pay');
  ok(/aria-pressed="true">By location/.test(s.list) && /<th class="hm">Day<\/th><th>Name<\/th>/.test(s.list) && !/<th class="hm">Site<\/th>/.test(s.list), 'by location a Day column takes the Site column\'s place');
  ok(/<td class="hm">Sat Nov 21<\/td>/.test(s.list) && /<div class="mob muted small">Sat Nov 21 · 8 am to 12:30 pm · no lunch<\/div>/.test(s.list), 'the day on its first line, and on phones under the name');
});
check('pay the page can\'t vouch for never shows as a figure: a line read after the pay, pay read for another period, no pay function yet', () => {
  const missing = view({ me: APPROVE, pay: { period: P, rows: new Map([...paid].slice(0, 2)) } });
  ok(/Pay is missing for 1 line, so the pay shown is short\. Reload the page\./.test(missing.status) && /title="Not read yet: reload the page">–<\/td>/.test(missing.list), 'a line with no pay says so');
  const other = view({ me: APPROVE, pay: { period: '2026-11-07', rows: paid } });
  ok(!/\$/.test(other.status + other.list), 'pay read for another period never shows');
  const none = view({ me: APPROVE, payErr: 'the server isn’t set up for it yet' });
  ok(/Pay isn’t shown: the server isn’t set up for it yet\./.test(none.status) && !/\$/.test(none.list) && /<b>20\.67<\/b>hours/.test(none.status), 'before crew-hours-pay.sql is applied: hours as before, and why there is no pay');
  ok(!/Pay isn’t shown/.test(view({ me: ENTER, payErr: 'x' }).status), 'the people who enter are never told about pay');
});
// the facility bubbles as drawn: each one's words, on or off, and ✓ when it carries the check; the line under them; the lines listed
const bubbles = html => [...html.matchAll(/<button type="button" (?:data-allsites|data-site="[^"]*") aria-pressed="(true|false)">(<span aria-hidden="true">✓ <\/span>)?([^<]+)<\/button>/g)]
  .map(m => m[3] + (m[1] === 'true' ? ' on' : ' off') + (m[2] ? ' ✓' : ''));
const showingOf = html => (html.match(/<div class="muted small facs-n">([^<]*)<\/div>/) || [])[1] || null;
const idsIn = html => [...html.matchAll(/<tr data-id="([^"]+)"/g)].map(m => m[1]).join(' ');
const withPay = o => view(Object.assign({ me: APPROVE, pay: { period: P, rows: paid } }, o));
const noR3 = new Map([...paid].slice(0, 2));   // r3's pay not read yet
const duplicateFixture = {id:'duplicate:r1:r3', kind:'duplicate', exact:true, shift_id:'r1',
  person:'Test <Example>', work_date:P,period:P,site:'Slane',clock_in:'08:00',clock_out:'12:30',
  hours:4.5,break_minutes:0,photo_path:'private-one',updated_at:'v1'};
duplicateFixture.other = {...duplicateFixture,shift_id:'r3',site:'Imperial',updated_at:'v2',photo_path:'private-two'};
check('crew pay shows both lines of an exact repeat and only offers approval overrides for possible overlaps', () => {
  const S={me:APPROVE}, pair=duplicateFixture;
  const html = new Function('CM','S',pageConst('esc')+'\n'+pageFn('pairHTML')+'\nreturn pairHTML;')(CM,S);
  const msg=html(pair,0);
  for (const part of ['Duplicate shift','Test &lt;Example&gt;','View line 1','View line 2','Slane','Imperial','Sheet 1','Sheet 2']) ok(msg.includes(part),part);
  ok(!/data-resolve|private-one|private-two/.test(msg),'no dismiss button or raw photo references for an exact copy');
  ok(html({...pair,exact:false},0).includes('Keep both with a reason'),'reviewer can verify a partial overlap');
  S.me=ENTER;
  ok(!html({...pair,exact:false},0).includes('data-resolve'),'no override for entry-only access');
  for (const listBy of ['day','site']){
    const v=withPay({listBy,duplicates:[pair]});
    eq((v.list.match(/Duplicate shift/g)||[]).length,2,'both marked');
    ok(v.status.includes('$462.34'),'alerts never edit the totals');
    const f=withPay({listBy,duplicates:[pair],sitesOff:new Set(['23rd'])});
    eq((f.list.match(/Duplicate shift/g)||[]).length,1,'remaining line flagged when its partner is hidden');
  }
});
{
  const pair=duplicateFixture, S={period:P,rows:[{...shown[0],updated_at:'v1'}],duplicates:[pair]}, calls=[];
  const ctx={CM,S,DEMO:false,siteLabel:r=>r.company,confirm:()=>true,toast(){},
    $:()=>({scrollIntoView(){}}),rpc:async(name,args)=>calls.push([name,args]),
    openPeriod:async()=>({review:S.duplicates})};
  vm.createContext(ctx);
  vm.runInContext(['reviewReminder','removeRow','doSubmit','doApprove'].map(pageFn).join('\n'),ctx);
  await ctx.doSubmit(); await ctx.doApprove();
  const n=calls.length;
  await ctx.removeRow('r1');
  S.duplicates=[{...pair,period:'2026-11-07',other:{...pair.other,period:'2026-11-07'}}];
  const different=await ctx.reviewReminder();
  ctx.openPeriod=async()=>{S.rows=[];return {review:[]};};
  const stale=await ctx.reviewReminder();
  check('a repeat stops both decisions in affected periods and a stale screen cannot silently remove the last copy',()=>{
    eq(n,0,'no submission or approval request');
    eq(calls,[['crew_remove_checked',{p_id:'r1',p_seen:[{id:'r1',updated_at:'v1'},{id:'r3',updated_at:'v2'}]}]],'verify both versions before removing');
    ok(typeof different==='string' && stale===null,'unrelated periods remain available and changed totals require another look');
  });
}
check('a verified display name follows only the approved IDs and leaves the pay route alone', () => {
  const label = 'Sample Person (Test One)';
  const names = CM.displayNames([{shift_id:'r1',shift_name:'Test One',display_name:label},
    {roster_id:'g1',display_name:label}]);
  const person = {id:'g1',first:'Sample',last:'Person',gusto_distro:true,active:true};
  const manual = {...shown[0],category:'distro',work_date:'2026-11-06',pay_period:P,note:'[Missed] '+label+', Nov 6. Added later.'};
  for (const listBy of ['day','site']){
    const v = withPay({rows:[manual],names,listBy});
    ok(v.corrections.includes('<b>'+label+'</b>') && !v.corrections.includes('Note · '), 'show the two names together once');
    ok(v.list.includes(label) && !v.list.includes('Added later.') && v.status.includes('$90.00'), 'original pay and no repeated note');
  }
  eq(CM.lineName({...manual,id:'else'},names),'Test One','same spelling on a different shift');
  eq(CM.lineName({...manual,first:'New'},names),'New One','edited manual name');
  eq(CM.lineName({...manual,roster_id:'other'},names),'Test One','reassigned shift');
  eq(CM.lineName({...manual,id:'import',roster_id:person.id},names),label,'approved roster ID');
  eq(CM.lineName(manual), 'Test One', 'missing label data');
  eq(CM.matchTyped([person],label,names),person,'picker selects the original record');
  eq(CM.matchTyped([person],'Test One',names),null,'display does not add an alias');
  ok(CM.isCrewRow(manual,[person]) && !CM.isCrewRow({...manual,roster_id:person.id},[person]),'crew and Gusto stay separate');
  const malicious = CM.displayNames([{shift_id:'r1',shift_name:'Test One',display_name:'<bad>'}]);
  ok(withPay({rows:[manual],names:malicious}).corrections.includes('&lt;bad&gt;'),'escape display labels');
});
check('included corrections stand out in both groupings without changing the rows or total', () => {
  const rows = [
    {...shown[0], work_date:'2026-11-06',pay_period:P,note:'[Missed] Test Person (Test One), Nov 6. Private detail.'},
    {...shown[1], note:'[Missed] [crew pay] Paper sheet. See payroll.'},
    {...shown[2], note:'[Missed review] Check times.'}
  ];
  for (const listBy of ['day','site']){
    const v = withPay({rows,listBy});
    eq((v.corrections.match(/data-jump=/g) || []).length,2,'only included shifts');
    ok(v.corrections.includes('Worked <b>Fri Nov 6</b>') && v.corrections.includes('Nov 21 to Dec 4')
       && v.corrections.includes('Test Person (Test One)') && !v.corrections.includes('Private detail'), 'original date, assigned period and brief context');
    ok(v.corrections.includes('4h 30m') && v.corrections.includes('$90.00') && v.corrections.includes('Carried forward'), 'shift detail');
    ok(!v.corrections.includes('Test Three') && v.list.includes('Missed · confirm hours'), 'unresolved items remain distinct');
    eq((v.list.match(/class="(?:d1 )?corrected"/g) || []).length,2,'strong row highlights');
    eq(idsIn(v.list).split(' ').sort(),['r1','r2','r3'],'each listed once');
    ok(v.status.includes('$462.34') && v.status.includes('20.67'), 'period totals stay put');
  }
  eq(withPay({}).corrections,'','no section in ordinary periods');
  const hidden = view({me:ENTER, rows, sitesOff:new Set(['23rd'])});
  ok(hidden.corrections.includes('Test One') && !hidden.corrections.includes('$') && !hidden.list.includes('Test One'), 'whole-period summary, no invented pay');
  const other = view({me:ENTER, rows, pay:{period:'2026-11-07',rows:paid}});
  ok(!other.corrections.includes('$'), 'stale pay never appears');
  eq(CM.correctionKind({pay_period:P, work_date:P}),'','period override within original period is ordinary');
  eq(CM.correctionKind({pay_period:P, work_date:'2026-11-01',note:'[Missed review]'}),'','review takes priority');
  eq(CM.correctionExcerpt({note:'[Missed] $500.'}),'','no pay from a note');
  eq(CM.correctionExcerpt({note:'[Missed] Test A. Person (Test One). Details.'}),'Test A. Person (Test One)','keep initials in a name');
  eq(CM.duration(9.883),'9h 53m','decimal time to nearest minute');
  const safe = withPay({rows:[{...rows[0],first:'<name>',note:'[Missed] <b>Test</b>.'}]});
  ok(safe.corrections.includes('&lt;name&gt;') && safe.corrections.includes('&lt;b&gt;Test&lt;/b&gt;') && !safe.list.includes('<b>Test</b>'), 'escape names and notes');
});
check('the list\'s facility bubbles (Gianni 2026-12-04: "facility bubbles like the packaging app so i can select all or multiple"): under the title, All and each facility in the page\'s order, every one on at first', () => {
  const v = withPay({});
  ok(/<h2 style="margin:0">Lines this pay period<\/h2><div class="seg" role="group" aria-label="Show the lines">(?:(?!<\/div>)[\s\S])*<\/div><\/div><div class="facs" role="group" aria-label="Facilities"><span class="facs-l" aria-hidden="true">Facilities<\/span><div class="bubs"><button type="button" data-allsites aria-pressed="true">All<\/button>/.test(v.list),
    'a Facilities row under the title row (By day | By location still beside the title), All first');
  eq(bubbles(v.list), ['All on', '23rd St (Slane) on ✓', '15th St (Imperial) on ✓', '25th St distro (packing) on ✓'], 'All pressed, then every facility on with its check');
  const row = (v.list.match(/<div class="bubs">([\s\S]*?)<\/div>/) || [])[1] || '';
  eq([(row.match(/<button\b/g) || []).length, (row.match(/<button type="button" data-(?:allsites|site="[^"]*") aria-pressed="(?:true|false)">/g) || []).length], [4, 4],
    'All and three facility bubbles, each a type="button" with aria-pressed');
  eq([idsIn(v.list), showingOf(v.list), /No facility picked/.test(v.list)], ['r3 r1 r2', null, false], 'every line listed, with no Showing line and no "No facility picked." while nothing is off');
});
check('with one or two facilities off the list holds only the others\' lines, by day and by location, and each heading counts the lines shown', () => {
  const day1 = withPay({ sitesOff: new Set(['23rd']) });
  eq([idsIn(day1.list), heads(day1.list)], ['r3 r2', ['Sat Nov 21 · 1 line · 8.17 h · $212.34', 'Sun Nov 22 · 1 line · 8 h · $160.00']], 'by day, 23rd St off: its line is gone and Sat Nov 21 counts only the line left');
  const site1 = withPay({ sitesOff: new Set(['23rd']), listBy: 'site' });
  eq([idsIn(site1.list), heads(site1.list)], ['r3 r2', ['15th St (Imperial) · 1 line · 8.17 h · $212.34', '25th St distro (packing) · 1 line · 8 h · $160.00']], 'by location: its heading is gone');
  const day2 = withPay({ sitesOff: new Set(['23rd', '25th-distro']) });
  eq([idsIn(day2.list), heads(day2.list)], ['r3', ['Sat Nov 21 · 1 line · 8.17 h · $212.34']], 'by day, two off: a day with no line left is gone');
  const site2 = withPay({ sitesOff: new Set(['23rd', '25th-distro']), listBy: 'site' });
  eq([idsIn(site2.list), heads(site2.list)], ['r3', ['15th St (Imperial) · 1 line · 8.17 h · $212.34']], 'by location, two off');
  eq(bubbles(site2.list), ['All off', '23rd St (Slane) off', '15th St (Imperial) on ✓', '25th St distro (packing) off'], 'All not pressed; a facility off has no fill and no check');
  for (const x of [day1, site1, day2, site2]) ok(!/No facility picked/.test(x.list), 'lines still listed: no "No facility picked."');
  ok(/aria-pressed="true">By location/.test(site2.list), 'By day | By location stays as it was');
  eq(heads(withPay({ pay: { period: P, rows: noR3 } }).list)[0], 'Sat Nov 21 · 2 lines · 12.67 h · pay not known for 1 line', 'a heading with a line whose pay isn\'t known says so, never a short figure');
  eq(heads(withPay({ pay: { period: P, rows: noR3 }, sitesOff: new Set(['15th']) }).list)[0], 'Sat Nov 21 · 1 line · 4.5 h · $90.00', 'with that line\'s facility off, the figure of the line shown');
});
check('with a facility off, one line under the bubbles says what the list holds ("Showing 2 of 3 lines · 16.17 h · $372.34"), its pay only as a whole figure', () => {
  eq(showingOf(withPay({ sitesOff: new Set(['23rd']) }).list), 'Showing 2 of 3 lines · 16.17 h · $372.34', 'with pay');
  eq(showingOf(withPay({ sitesOff: new Set(['23rd']), pay: { period: P, rows: noR3 } }).list), 'Showing 2 of 3 lines · 16.17 h · pay not known for 1 line', 'a line shown whose pay isn\'t known: never a short figure');
  eq(showingOf(withPay({ sitesOff: new Set(['15th']), pay: { period: P, rows: noR3 } }).list), 'Showing 2 of 3 lines · 12.5 h · $250.00', 'the line with no pay is the one turned off: the figure');
  eq(showingOf(view({ me: { can_enter: false, can_approve: false }, pay: { period: P, rows: paid }, sitesOff: new Set(['23rd']) }).list), 'Showing 2 of 3 lines · 16.17 h', 'no pay for someone not on the pay list');
  eq(showingOf(view({ me: ENTER, sitesOff: new Set(['23rd']) }).list), 'Showing 2 of 3 lines · 16.17 h', 'no pay before the pay read comes back');
});
check('a facility\'s bubble turns it off and back on and the list redraws; All is pressed while none is off, does nothing then, and turns every one back on', () => {
  const v = withPay({}), before = v.list;
  eq([v.press('allsites'), v.S.sitesOff.size], [before, 0], 'All with every facility on: nothing changes');
  const one = v.press('site', '23rd');
  eq([[...v.S.sitesOff], idsIn(one), bubbles(one)], [['23rd'], 'r3 r2', ['All off', '23rd St (Slane) off', '15th St (Imperial) on ✓', '25th St distro (packing) on ✓']],
    'pressed: 23rd St off, its line gone, its bubble unfilled with no check, All no longer pressed');
  const two = v.press('site', '25th-distro');
  eq([[...v.S.sitesOff], idsIn(two)], [['23rd', '25th-distro'], 'r3'], 'several can be off at once');
  const back = v.press('site', '23rd');
  eq([[...v.S.sitesOff], idsIn(back)], [['25th-distro'], 'r3 r1'], 'pressed again: back on');
  eq([v.press('allsites'), v.S.sitesOff.size], [before, 0], 'All: every facility on again, the list as it was');
});
check('a press from the keyboard keeps its place: the list is drawn anew and the bubble pressed has the focus again, to go on to the next; a click or a tap leaves the focus be', () => {
  const v = withPay({});
  v.press('site', '23rd', 'key');
  eq(v.focused(), { site: '23rd' }, 'Enter or Space on 23rd St: its new bubble has the focus');
  v.press('site', '25th-distro', 'key');
  eq([v.focused(), [...v.S.sitesOff]], [{ site: '25th-distro' }, ['23rd', '25th-distro']], 'and then the next one pressed');
  v.press('allsites', null, 'key');
  eq([v.focused(), v.S.sitesOff.size], [{ allsites: '' }, 0], 'All: the new All');
  const m = withPay({});
  m.press('site', '23rd');
  eq([m.focused(), [...m.S.sitesOff]], [null, ['23rd']], 'a click: turned off, the focus left be');
});
check('a facility turned off with no line in the period shown is forgotten at each draw, as the tracker forgets its stale exclusions', () => {
  const v = withPay({ sitesOff: new Set(['23rd', 'olympic', 'co:Gone']) });
  eq([[...v.S.sitesOff], bubbles(v.list)[0], showingOf(v.list)], [['23rd'], 'All off', 'Showing 2 of 3 lines · 16.17 h · $372.34'], 'only the one with lines stays off');
  const gone = withPay({ sitesOff: new Set(['olympic']) });
  eq([gone.S.sitesOff.size, bubbles(gone.list)[0], showingOf(gone.list)], [0, 'All on', null], 'off only where there are no lines: nothing is off');
  const empty = withPay({ rows: [], sitesOff: new Set(['23rd']) });
  eq([empty.S.sitesOff.size, /Nothing yet/.test(empty.list)], [0, true], 'a period with no lines forgets them all');
});
check('the bubbles show at 2 or more facilities, or while one is off (so a narrowing can be undone); with every facility off, "No facility picked." and no table', () => {
  const one = withPay({ rows: [shown[0], Object.assign({}, shown[0], { id: 'r4', last: 'Four', clock_in: '13:00:00', clock_out: '15:00:00', hours: 2 })] });
  eq([/aria-label="Facilities"/.test(one.list), idsIn(one.list)], [false, 'r1 r4'], 'every line at one facility and nothing off: no bubbles');
  const two = withPay({ rows: [shown[0], shown[2]] });
  eq([bubbles(two.list), idsIn(two.list), /No facility picked/.test(two.list)], [['All on', '23rd St (Slane) on ✓', '15th St (Imperial) on ✓'], 'r3 r1', false],
    'lines at exactly two facilities and nothing off: the bubbles show');
  const oneOff = withPay({ rows: [shown[0]], sitesOff: new Set(['23rd']) });
  eq([bubbles(oneOff.list), /No facility picked\./.test(oneOff.list)], [['All off', '23rd St (Slane) off'], true], 'that one facility off: the bubbles stay, to turn it back on');
  const none = withPay({ sitesOff: new Set(['23rd', '15th', '25th-distro']) });
  ok(/<div class="day"><p class="muted">No facility picked\.<\/p><\/div>/.test(none.list) && !/<table|<h3/.test(none.list) && showingOf(none.list) === null, 'every facility off: No facility picked., no table, no Showing line');
  eq(bubbles(none.list), ['All off', '23rd St (Slane) off', '15th St (Imperial) off', '25th St distro (packing) off'], 'every bubble still there');
  eq(bubbles(none.press('site', '15th')), ['All off', '23rd St (Slane) off', '15th St (Imperial) on ✓', '25th St distro (packing) off'], 'a press turns one back on');
  eq(idsIn(none.press('allsites')), 'r3 r1 r2', 'and All brings every line back');
});
check('the bubbles never change the top box: its people, hours, pay and lines, Submit and Approve stay the whole period', () => {
  const sub = { [P]: { pay_period: P, status: 'submitted', submitted_by: 'diana@wizardtrees.com', submitted_at: '2026-12-05T19:00:00Z' } };
  for (const me of [ENTER, APPROVE]) for (const subs of [{}, sub]){
    eq(withPay({ me, subs, sitesOff: new Set(['23rd', '15th']) }).status, withPay({ me, subs }).status, 'the same top box with two facilities off');
  }
  ok(/<span><b>3<\/b>people<\/span><span><b>20\.67<\/b>hours<\/span><span><b>\$462\.34<\/b>pay<\/span><span><b>3<\/b>lines<\/span>/.test(withPay({ sitesOff: new Set(['23rd']) }).status), 'the whole period\'s people, hours, pay and lines');
  for (const f of ['renderStatus', 'doSubmit', 'doApprove', 'doReopen']) ok(!/sitesOff|onSites/.test(pageFn(f)), f + ' never reads the bubbles');
});
check('saving a sheet turns its facility back on, so the lines just saved never land out of sight', () => {
  const save = pageFn('saveSheet'), at = save.indexOf('S.sitesOff.delete(site.key);');
  ok(at > save.indexOf(".from('distro_shifts').insert(made)") && at > 0 && at < save.indexOf('await openPeriod(S.period)'), 'once the lines are saved, before the list is drawn again');
  ok(/const sh = S\.sheet, day = \$\('dayIn'\)\.value, site = S\.site;/.test(save) && /category: site\.category, work_date: day, company: site\.company,/.test(save), 'the lines saved are at S.site\'s company and kind of work');
  for (const s of sitesCtx.SITES) eq(siteFn({ company: s.company, category: s.category }).key, s.key, 'a line saved at ' + s.label + ' sits under its own bubble');
});
check('the bubbles are buttons in a group, about 32px tall, wrapping on phones, filled when on and struck through when off; what is off is kept for the visit only', () => {
  ok(/^const S = \{[^\n]*listBy: 'day', sitesOff: new Set\(\) \};$/m.test(page), 'S.sitesOff starts empty with each visit');
  eq((page.match(/searchParams\.set\(/g) || []).length, 1, 'the address carries the period only');
  ok(/\.facs\{[^}]*flex-wrap:wrap/.test(src) && /\.bubs\{[^}]*flex-wrap:wrap/.test(src), 'the row and the bubbles wrap');
  ok(/\.bubs button\{[^}]*min-height:32px/.test(src) && /@media \(max-width:640px\)\{\n  \.bubs button\{min-height:36px\}/.test(src), 'about 32px tall, 36px on phones');
  ok(/\.bubs button\[aria-pressed="true"\]\{background:var\(--acc\);color:var\(--acc-ink\);font-weight:600\}/.test(src) && /\.bubs button\[data-site\]\[aria-pressed="false"\]\{text-decoration:line-through\}/.test(src),
    'on: filled like the page\'s pressed buttons; off: struck through');
});
// loadPay as written, with a stand-in for the server
async function runLoadPay(me, answer, moveTo){
  const calls = [], S = { me, period: P, pay: 'untouched', payErr: 'untouched' };
  const ctx = { S, rpc: async (name, args) => { calls.push(name + ' ' + args.p_period); if (moveTo) S.period = moveTo; if (answer instanceof Error) throw answer; return answer; } };
  vm.createContext(ctx);
  vm.runInContext(pageFn('loadPay') + '\nthis.loadPay = loadPay;', ctx);
  await ctx.loadPay(P);
  return { calls, pay: S.pay, err: S.payErr };
}
const lp = {
  enter: await runLoadPay(ENTER, { rows: [] }),
  approve: await runLoadPay(APPROVE, { pay_period: P, rows: [{ id: 'r1', rate: 20, people: 1, total: 90 }] }),
  missingFn: await runLoadPay(APPROVE, new Error('Could not find the function public.crew_hours_pay(p_period) in the schema cache')),
  refused: await runLoadPay(APPROVE, new Error('only the people who approve crew hours see their pay')),
  moved: await runLoadPay(APPROVE, { rows: [{ id: 'r1', total: 90 }] }, '2026-12-05'),
};
check('loadPay asks the server only for an approver, and keeps what came back only for the period it asked about', () => {
  eq([lp.enter.calls, lp.enter.pay.period, lp.enter.err], [['crew_hours_pay ' + P], P, ''], 'an account that may only enter asks too, once for the period');
  eq([lp.approve.calls, lp.approve.pay.period, [...lp.approve.pay.rows.keys()], lp.approve.err], [['crew_hours_pay ' + P], P, ['r1'], ''], 'the approver asks once for the period');
  eq([lp.missingFn.pay, lp.missingFn.err], [null, 'the server isn’t set up for it yet'], 'no function yet: no pay, and why');
  eq([lp.refused.pay, lp.refused.err], [null, 'only the people who approve crew hours see their pay'], 'refused: no pay, and the server\'s words');
  eq([lp.moved.pay, lp.moved.err], ['untouched', 'untouched'], 'another period opened meanwhile: its own read fills it');
});
const paySql = fs.readFileSync(path.join(ROOT, 'supabase/crew-hours-pay.sql'), 'utf8');
const payVerify = fs.readFileSync(path.join(ROOT, 'supabase/crew-hours-pay-verify.sql'), 'utf8');
check('crew-hours-pay.sql: one definer read for the approvers only, each crew line\'s stored total (the tracker\'s figure), signed-in only; its verify rolls back', () => {
  const body = paySql.replace(/--[^\n]*/g, '');
  ok(/create or replace function public\.crew_hours_pay\(p_period date\) returns jsonb\s+language plpgsql stable security definer set search_path = public as/.test(body), 'a stable definer with its search_path');
  ok(/me jsonb := public\.crew_me\(\);/.test(body) && /if not \(coalesce\(\(me ->> 'can_approve'\)::boolean, false\) or coalesce\(\(me ->> 'can_enter'\)::boolean, false\)\) then\s+raise exception 'not_allowed: /.test(body), 'it refuses anyone crew_me doesn\'t list (enter or approve)');
  ok(/where public\.crew_row_is_crew\(s\) and public\.crew_row_period\(s\) = p_period and s\.company <> 'WTNY'/.test(body), 'the crew lines of the period, as crew_period_summary counts them');
  ok(/'total', s\.total/.test(body) && /'rate', s\.rate/.test(body) && !/\b(?:s\.)?(?:rate|hours|people)\s*\*|\*\s*(?:s\.)?(?:rate|hours|people)\b/.test(body), 'each line\'s stored total, never worked out again here');
  ok(/revoke all on function public\.crew_hours_pay\(date\) from public, anon;/.test(body) && /grant execute on function public\.crew_hours_pay\(date\) to authenticated;/.test(body), 'signed-in only');
  ok(!/drop table|truncate/i.test(body) && !/@|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i.test(body), 'no drops, no addresses, no ids');
  ok(/^begin;$/m.test(payVerify) && /^rollback;\s*$/m.test(payVerify) && !/^\s*commit\b/im.test(payVerify), 'the verify rolls back');
  for (const t of ['A3', 'B1', 'B4', 'B6', 'C1', 'C2', 'C5', 'C7', 'D1']) ok(payVerify.includes("cp_v('" + t + ' '), 'the verify lost check ' + t);
});
check('the SQL: approver-only reopen and approve, Diana and Gianni seeded, the lock trigger, the half-hour reminder job, no secret in the file', () => {
  ok(/create trigger crew_lock_guard before insert or update or delete on public\.distro_shifts/.test(sql), 'lock trigger');
  ok(/'diana@wizardtrees\.com',\s*true, false/.test(sql) && /'gianni@wizardtrees\.com', true, true/.test(sql), 'Diana enters, Gianni approves');
  ok(/only Gianni approves/.test(sql) && /only Gianni reopens/.test(sql), 'approve and reopen are the approver\'s');
  ok(/cron\.schedule\('crew-hours-reminders', '0,30 \* \* \* \*'/.test(sql), 'the reminder job runs every half hour');
  ok(/gen_random_bytes/.test(sql) && !/[0-9a-f]{40,}/.test(sql), 'the secret is made in the database, never written here');
  ok(!/drop table|truncate/i.test(sql), 'the SQL runner refuses drops');
});
const sched = await import(pathToFileURL(path.join(ROOT, 'supabase/functions/crew-hours-notify/schedule.js')).href);
check('reminders: Friday from 6:30 pm, Saturday and Sunday from 11 am, Los Angeles time across daylight saving', () => {
  eq(sched.dueReminder('2026-12-04', 18 * 60 + 29), null, 'Friday 6:29 pm');
  eq(sched.dueReminder('2026-12-04', 18 * 60 + 30), { kind: 'friday', period: '2026-11-21' }, 'Friday 6:30 pm');
  eq(sched.dueReminder('2026-12-05', 10 * 60 + 59), null, 'Saturday 10:59 am');
  eq(sched.dueReminder('2026-12-05', 11 * 60), { kind: 'saturday', period: '2026-11-21' }, 'Saturday 11 am');
  eq(sched.dueReminder('2026-12-06', 11 * 60 + 30), { kind: 'sunday', period: '2026-11-21' }, 'Sunday');
  eq(sched.dueReminder('2026-12-07', 12 * 60), null, 'Monday: nothing');
  eq(sched.dueReminder('2026-11-28', 18 * 60 + 30), null, 'a mid-period Saturday');
  eq(sched.laNow(new Date('2026-12-05T02:30:00Z')), { date: '2026-12-04', mins: 18 * 60 + 30 }, 'winter: UTC-8');
  eq(sched.laNow(new Date('2026-07-17T01:30:00Z')), { date: '2026-07-16', mins: 18 * 60 + 30 }, 'summer: UTC-7');
  eq(sched.periodLabel('2026-11-21'), 'Nov 21 - Dec 4', 'ASCII label for subjects');
  eq(sched.periodStart('2026-12-04'), '2026-11-21', 'the same periods as the page');
});
check('Crew hours is a Google sign-in only (crew_me reads ts_google_email, never ts_my_email, which takes app_signin passwords)', () => {
  const body = (sql.match(/create or replace function public\.crew_me\(\)[\s\S]*?\$\$;/) || [''])[0].replace(/--[^\n]*/g, '');
  ok(/where a\.email = public\.ts_google_email\(\) and a\.active and is_staff\(\)/.test(body), 'crew_me must read ts_google_email');
  ok(!/ts_my_email/.test(body), 'crew_me must not read ts_my_email (a password sign-in marked app_signin would approve crew pay)');
});
check('the email function imports its schedule and never sends on a dry run', () => {
  const fn = fs.readFileSync(path.join(ROOT, 'supabase/functions/crew-hours-notify/index.ts'), 'utf8');
  ok(/from "\.\/schedule\.js"/.test(fn), 'index.ts must import ./schedule.js');
  ok(/if \(dry\) return \{ dry: true/.test(fn), 'dry run returns before sending');
  ok(/crew_notify_authorized/.test(fn), 'callers prove themselves with the vault secret');
});

console.log(`\n${failed ? '✗ ' + failed + ' of ' + (passed + failed) + ' check(s) failed, do not push' : '✓ all ' + passed + ' checks passed'}`);
process.exit(failed ? 1 : 0);
