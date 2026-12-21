// Checks the Production Pipeline page's sheet parsers (pipeline.html) on a made-up week laid out
// the way the DISTRO PIPELINE tab is, a made-up DISTRO SUPPLY tab, made-up Batch Label Sheet rows, and
// made-up task tracker rows for plan vs actual.
// Run: node tests/pipeline-check.mjs [real pipeline export.csv] [--supply=real supply export.csv]
//        [--batches=pipeline_batches rows as JSON] [--tasks=packaging_tasks rows as JSON] [--trims=pipeline_trims rows as JSON]
//        [--live=folder with the write-back research's saved copies of the sheet (grid.json, meta.json, sup/)]
// Run this before every push that touches pipeline.html: any failure means do not push.
import { readFileSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const html = readFileSync(new URL('../pipeline.html', import.meta.url), 'utf8');

// the page as a whole: a truncated write or one syntax error takes the whole board down for the crew
assert.ok(html.length > 150_000 && /<\/html>\s*$/i.test(html), `pipeline.html is complete (${Math.round(html.length / 1024)} KB, ends with </html>)`);
{
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const tmp = path.join(os.tmpdir(), `pipeline-inline-${process.pid}.js`);
  writeFileSync(tmp, scripts.join('\n;\n'));
  try { execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' }); }
  catch (e) { assert.fail('an inline script does not parse:\n' + String(e.stderr || e.message).split('\n').slice(0, 6).join('\n')); }
  finally { rmSync(tmp, { force: true }); }
  // every page is three pieces: its nav button, its <section id="view-X">, and its entry in RENDER
  const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
  const nav = [...markup.matchAll(/<button[^>]*data-view="([^"]+)"/g)].map(m => m[1]);
  const secs = [...markup.matchAll(/<section id="view-([^"]+)"/g)].map(m => m[1]);
  const rend = [...((html.match(/const RENDER = \{(.*)\};/) || [])[1] || '').matchAll(/(?:^|,)\s*([\w-]+):/g)].map(m => m[1]);
  for (const v of nav) assert.ok(secs.includes(v) && rend.includes(v), `page "${v}" has a nav button, a <section id="view-${v}"> and a RENDER entry`);
  for (const v of secs) assert.ok(nav.includes(v), `<section id="view-${v}"> has a nav button`);
  console.log(`page structure: ${scripts.length} inline script(s) parse; pages ${nav.join(', ')} each have a button, a section and a renderer`);
  // the Delivery/Visit schedule: beta until its owner says launch; its frame lives outside <main> (a frame inside a hidden
  // section has no size, and moving a loaded frame reloads it); the address and messages are the agreement with ba/index.html
  assert.match(markup, /<button[^>]*data-view="visits"[^>]*data-beta/, 'the Delivery/Visit schedule tab keeps data-beta until launch');
  assert.match(markup, /<\/main>\s*(?:<!--[\s\S]*?-->\s*)?<div id="vs-host"/, 'the schedule frame host sits right after </main>');
  assert.ok(!/<main[\s\S]*id="vs-host"[\s\S]*<\/main>/.test(markup), 'the schedule frame host is not inside <main>');
  assert.ok(html.includes(`'ba/index.html?embed=schedule&board=CA'`), 'the frame opens the BA app in schedule-only mode for the CA board');
  assert.ok(/source: 'pipeline', type/.test(html) && /d\.source !== 'ba-schedule'/.test(html) && /e\.origin !== location\.origin/.test(html),
    'the page speaks the agreed messages and checks where they come from');
  // the Week | Month toggle is drawn by the script (data-wkmode), never a static page button
  assert.ok(!/data-view="month"/.test(markup) && !/<section id="view-month"/.test(markup), 'the month view is a mode of the production schedule, not a page');
  // the Admin page: beta until its owner says launch, and hidden until pipeline_is_admin() says yes for this account
  assert.match(markup, /<button(?=[^>]*data-view="admin")(?=[^>]*data-beta)(?=[^>]*\shidden)[^>]*>/, 'the Admin tab keeps data-beta and starts hidden');
  assert.ok(/sb\.rpc\('pipeline_is_admin'\)/.test(html) && /btn\.hidden = !ok/.test(html), 'the Admin tab shows only when pipeline_is_admin() says yes');
  for (const fn of ['pipeline_admin_editors', 'pipeline_admin_settings', 'pipeline_admin_log_list', 'pipeline_admin_settings_set', 'pipeline_admin_editor_set',
    'pipeline_admin_editor_add', 'pipeline_admin_editor_remove', 'pipeline_sync_status', 'pipeline_sync_set'])
    assert.ok(html.includes(`sb.rpc('${fn}'`), `the Admin page calls ${fn}`);
  assert.ok(!/from\('pipeline_(editors|write_settings|admin_log|sync_settings|sync_state|sync_runs)'\)/.test(html),
    'the page never reads the editors, the switches, the admin log or the sync tables directly');
  // Add only adds: it calls pipeline_admin_editor_add, never the add-or-change pipeline_admin_editor_set
  const addFn = (html.match(/\nfunction adminAdd\(\) \{[\s\S]*?\n\}\n/) || [''])[0];
  assert.ok(addFn.includes("sb.rpc('pipeline_admin_editor_add'") && !addFn.includes('pipeline_admin_editor_set') && addFn.includes("'editor-exists'"),
    'Add calls pipeline_admin_editor_add and handles its "already on the list" refusal');
  // the live-sheet yes: sent only after a confirm, and asked again when the server says the page's switches were out of date
  const setFn = (html.match(/\nfunction adminSet\(patch, after\) \{[\s\S]*?\n\}\n/) || [''])[0];
  assert.ok(/ADMIN\.liveAsk\(s, patch\)/.test(setFn) && /p_live_ok: true/.test(setFn) && /hint === 'confirm-live'/.test(setFn) &&
    /sb\.rpc\('pipeline_admin_settings'\)/.test(setFn) && (setFn.match(/confirm\(/g) || []).length === 2,
    'a change that opens real writes asks first, and asks again on fresh switches when the server refuses it');
  // the server side of both: pipeline-admin.sql refuses without the yes, and Add refuses someone already listed
  const adminSql = readFileSync(new URL('../supabase/pipeline-admin.sql', import.meta.url), 'utf8');
  assert.match(adminSql, /p_live_ok\s+boolean default null\)/, 'pipeline_admin_settings_set takes p_live_ok');
  assert.match(adminSql, /drop function if exists public\.pipeline_admin_settings_set\(boolean, boolean, text, text\[\], text\[\], text\);/,
    'the old six-argument pipeline_admin_settings_set is dropped');
  assert.match(adminSql, /if v_now and not coalesce\(p_live_ok, false\)[\s\S]*?hint = 'confirm-live'/, 'the server refuses new real writes without the yes');
  assert.match(adminSql, /pipeline_admin_editor_add[\s\S]*?lock table public\.pipeline_editors[\s\S]*?hint = 'editor-exists'[\s\S]*?return public\.pipeline_admin_editor_set\(/,
    'pipeline_admin_editor_add refuses someone already listed, under the editors lock, before adding');
  assert.match(adminSql, /grant execute on function public\.pipeline_admin_editor_add\(text, text, boolean\) to authenticated;/);
  // a sync job's source id never reaches the page in full: the status gives only its last characters
  assert.ok(!/\.source_id\b/.test(html), 'the page never reads a sync source id');
}
const src = html.split('/* ===== PIPELINE PARSER START =====')[1].split('/* ===== PIPELINE PARSER END ===== */')[0];
const PIPE = new Function(`/*${src}; return PIPE;`)();
const supSrc = html.split('/* ===== SUPPLY PARSER START =====')[1].split('/* ===== SUPPLY PARSER END ===== */')[0];
const SUP = new Function('PIPE', `/*${supSrc}; return SUP;`)(PIPE);
const weekSrc = html.split('/* ===== WEEK MODEL START =====')[1].split('/* ===== WEEK MODEL END ===== */')[0];
const WEEK = new Function('PIPE', `/*${weekSrc}; return WEEK;`)(PIPE);
const batSrc = html.split('/* ===== BATCH MODEL START =====')[1].split('/* ===== BATCH MODEL END ===== */')[0];
// the live batch reader: its parsing is job.js's, word for word, so the live read and the hourly copy read rows alike
{
  const jobSrc = readFileSync(new URL('../supabase/functions/pipeline-batches-sync/job.js', import.meta.url), 'utf8');
  const want = jobSrc.slice(jobSrc.indexOf('const norm = s =>'), jobSrc.indexOf('export const SPEC')).trimEnd()
    .replace('export const iso', 'const iso').replace('export function parseBatches', 'function parseBatches').replace('export function parseGrid', 'function parseGrid');
  const readerSrc = html.split('/* ===== BATCH READER START =====')[1].split('/* ===== BATCH READER END ===== */')[0];
  const have = readerSrc.split('/* ---- COPY START (job.js) ---- */\n')[1].split('  /* ---- COPY END ---- */')[0].trimEnd();
  assert.equal(have, want, 'the page copy of parseGrid must match supabase/functions/pipeline-batches-sync/job.js (copy it again)');
  const PIPEstub = { parseCSV: text => text.trim().split('\n').map(l => l.split(',')) };
  const BATR = new Function('PIPE', `${readerSrc.slice(readerSrc.indexOf('const BATR'))}; return BATR;`)(PIPEstub);
  const csv = ['STATUS,STRAIN,ITEM,HRVST DATE,PCKG DATE,PRODUCTION BATCH,THC,METRC UID,TOTAL UNITS,TEST DATE',
    'PACKAGING,NEBULA,5PK,9/28/26,11/18/2026,N-92826-5PK,25.21%,1A406030005660A000006510,1200,',
    ',FINISHED/COMPLETE ITEMS,,,,,,,,',
    'DONE,TIDE,FLOWER,9/1/26,10/30/26,F1-T-9126-S,30.57%,1A406030005660A000005000,,10/20/26'].join('\n');
  const rows = BATR.fromCSV(csv, '2026-11-13').rows;
  assert.deepEqual(rows.map(r => [r.sheet_row, r.finished, r.status, r.harvest_date, r.package_date, r.thc, r.total_units, r.test_date]),
    [[2, false, 'PACKAGING', '2026-09-28', '2026-11-18', 25.21, 1200, null], [4, true, 'DONE', '2026-09-01', '2026-10-30', 30.57, null, '2026-10-20']],
    'the CSV reads like the .xlsx copy: percents, counts, both date forms, the finished divider');
  assert.equal(BATR.cellOf('0.30%'), 0.003, 'a percent is always a fraction first');
}
const BAT = new Function(`/*${batSrc}; return BAT;`)();
const actSrc = html.split('/* ===== ACTUALS MODEL START =====')[1].split('/* ===== ACTUALS MODEL END ===== */')[0];
const ACT = new Function('PIPE', `/*${actSrc}; return ACT;`)(PIPE);
const trySrc = html.split('/* ===== TRIM YIELD MODEL START =====')[1].split('/* ===== TRIM YIELD MODEL END ===== */')[0];
const TRIMY = new Function('PIPE', `/*${trySrc}; return TRIMY;`)(PIPE);
// the edit model reads crew lines back with WEEK.parseCrew, which the page defines later in the same script
const editSrc = html.split('/* ===== EDIT MODEL START =====')[1].split('/* ===== EDIT MODEL END ===== */')[0];
const EDIT = new Function('PIPE', 'SUP', 'WEEK', `/*${editSrc}; return EDIT;`)(PIPE, SUP, WEEK);
const adminSrc = html.split('/* ===== ADMIN MODEL START =====')[1].split('/* ===== ADMIN MODEL END ===== */')[0];
const ADMIN = new Function(`/*${adminSrc}; return ADMIN;`)();
const bstepSrc = html.split('/* ===== BATCH STEP MODEL START =====')[1].split('/* ===== BATCH STEP MODEL END ===== */')[0];
const BSTEP = new Function(`/*${bstepSrc}; return BSTEP;`)();
const harvSrc = html.split('/* ===== HARVEST MODEL START =====')[1].split('/* ===== HARVEST MODEL END ===== */')[0];
const HARV = new Function(`/*${harvSrc}; return HARV;`)();
const args = process.argv.slice(2), realPipe = args.find(a => !a.startsWith('--')),
  realSup = (args.find(a => a.startsWith('--supply=')) || '').slice(9),
  realBat = (args.find(a => a.startsWith('--batches=')) || '').slice(10),
  realTasks = (args.find(a => a.startsWith('--tasks=')) || '').slice(8),
  realTrims = (args.find(a => a.startsWith('--trims=')) || '').slice(8),
  // read-only copies of the live sheet saved by the write-back research, outside the repo; skipped when missing
  liveDir = (args.find(a => a.startsWith('--live=')) || '').slice(7) || path.join(os.homedir(), 'ar-automation/docs/pipeline-writeback/research-scripts');

// one week band: 14 columns, a (task, detail) pair per day
const blank = () => Array(14).fill('');
const rows = [['WIZARD TREES PRODUTION PIPELINE ', ...Array(13).fill('')]];
const hdr = blank();
['OCTOBER, MONDAY 12TH', 'OCTOBER, TUESDAY 13TH', 'OCTOBER, WEDNESDAY 14TH (LORENZO OOO)', 'OCTOBER, THURSDAY 15TH',
  'OCTOBER, FRIDAY 16TH', 'OCTOBER, SATURDAY 17TH', 'OCTOBER,SUNDAY 18TH'].forEach((t, k) => { hdr[k * 2] = t; });
rows.push(hdr);
const put = (r, day, task, detail) => { while (rows.length <= r) rows.push(blank()); rows[r][day * 2] = task; rows[r][day * 2 + 1] = detail; };
// Monday: trim with room + strain list (lights), crew line, a preroll run with strain rows
put(2, 0, 'TRIM - JUSTIN', 'ROOM a @ 15TH - ');
put(3, 0, '', 'ZANGBANGER\t8\t\nM8\t8\nBLACK LIGHT #6\t 1/2');
put(4, 0, 'NOURI ON CALL FOR PORTAL WORK', '');
put(5, 0, 'PREROLLS- GRIND, PRODUCE, PACKAGE, ADD BATCH LABEL (ADD VERIFICATION STICKER)', '');
put(6, 0, 'BLUEBANGER', '5PK .7G -- 500');
put(7, 0, '', '1G PREROLL- 450');
put(8, 0, 'TIDE', '5PK .7G -- 700');
put(9, 0, '', '1G PREROLL- 700');
put(10, 0, 'STAGE NABIS FOR NOV DROP 1', '');
// Tuesday: jars run (two strains), staff off, testing with a drop
put(2, 1, 'LORENZO & JUSTIN  - OFF', '');
put(3, 1, 'SORT/PACKAGE TO JARS (ADD VERIFICATION STICKER): BLACK MAGIC', '10 LBS- 3.5G (4-5 NUG MAX)');
put(4, 1, '', '10 CASES OF 1.5G BAGS (1-2  NUG MAX)');
put(5, 1, 'SORT/PACKAGE TO JARS (ADD VERIFICATION STICKER): SMOOTHIE', '12 LBS- 3.5G (4-5 NUG MAX)');
put(6, 1, 'TESTING SCHEDULED FOR NOV DROP 1 -  BLUEBANGER, TIDEBANGER, BLACK MAGIC', '');
put(7, 1, 'NABISPICKUP - NOV DROP 1', '');
// Wednesday: harvest, supply, "drop off" is not a day off, bare strain rows under a task
put(2, 2, 'HARVEST @ 23rd- ROOM 1', '');
put(3, 2, 'PREROLL ORDER ARRIVES- ADD TO SUPPLY SHEET', '');
put(4, 2, 'STIIIZY DROP OFF @ 9AM', '');
put(5, 2, 'PUFFCON - PACKAGE & LABEL - 3.5g', '');
put(6, 2, 'RIPTIDE', '1 LB');
put(7, 2, 'RIPETIDE', '2 LBS');
// next week header so the band closes
const hdr2 = blank();
['OCTOBER, MONDAY 19TH', 'OCTOBER, TUESDAY 20TH', 'OCTOBER, WEDNESDAY 21ST', 'OCTOBER, THURSDAY 22ND',
  'OCTOBER, FRIDAY 23RD', 'OCTOBER, SATURDAY 24TH', 'OCTOBER,SUNDAY 25TH'].forEach((t, k) => { hdr2[k * 2] = t; });
rows.push(blank(), hdr2);
const csv = rows.map(r => r.map(c => /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(',')).join('\n');

const weeks = PIPE.parse(csv);
// every item keeps the sheet cells it came from (row, column of the export), so the sheet's red marks can be tied back
{
  const mon = weeks[0].days[0].items;
  const trim = mon.find(i => i.type === 'trim'), pre = mon.find(i => i.type === 'prerolls');
  assert.deepEqual(trim.raw[0].at, [[2, 0], [2, 1], [3, 1]], 'the trim title cell and its two detail cells');
  assert.deepEqual(pre.raw[0].at, [[5, 0]], 'the pre-roll instruction row');
  assert.deepEqual(pre.lines.find(l => l.strain === 'TIDE' && l.size === '5pk').at, [[8, 0], [8, 1], [9, 1]], 'a strain line keeps its strain row');
  // and, for editing, the one cell its amount was read from, and every item its title cell
  assert.deepEqual(pre.lines.map(l => l.cell), [[6, 1], [7, 1], [8, 1], [9, 1]], 'each pre-roll line keeps the cell its amount is in');
  assert.deepEqual([trim.cell, pre.cell, mon.find(i => i.type === 'crew').cell], [[2, 0], [5, 0], [4, 0]], 'an item keeps its title cell');
  const jr = weeks[0].days[1].items.find(i => i.type === 'jars');
  assert.deepEqual([jr.cell, jr.lines.map(l => l.cell)], [null, [[3, 2], [5, 2]]], 'a jar run has no title cell of its own; each jar line keeps the cell naming its strain');
  assert.deepEqual(weeks.map(x => [x.headRow, x.lastRow]), [[1, 11], [12, 12]], 'each week keeps its header row and last row');
}
assert.equal(weeks.length, 2, 'two week bands');
const [w] = weeks;
assert.equal(w.start, '2026-10-12');
assert.deepEqual(w.days.map(d => d.date), ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18']);
assert.equal(w.days[2].note, 'LORENZO OOO');

const mon = w.days[0].items, tue = w.days[1].items, wed = w.days[2].items;
const trim = mon.find(i => i.type === 'trim');
assert.equal(trim.crew, 'JUSTIN');
assert.equal(trim.room, 'A'); assert.equal(trim.site, '15TH');
assert.deepEqual(trim.strains, [{ strain: 'ZANGBANGER', n: 8 }, { strain: 'M8', n: 8 }, { strain: 'BLACK LIGHT #6', n: 0.5 }]);
assert.ok(mon.some(i => i.type === 'crew' && /ON CALL/.test(i.title)));
const pre = mon.find(i => i.type === 'prerolls');
assert.deepEqual(pre.lines.map(l => [l.strain, l.size, l.n]),
  [['BLUEBANGER', '5pk', 500], ['BLUEBANGER', '1g', 450], ['TIDE', '5pk', 700], ['TIDE', '1g', 700]]);
const stage = mon.find(i => i.type === 'orders');
assert.equal(stage.drop, 'NOV DROP 1');

assert.equal(tue[0].type, 'crew', 'LORENZO & JUSTIN - OFF is a crew line');
const jars = tue.find(i => i.type === 'jars');
assert.equal(jars.note, 'ADD VERIFICATION STICKER');
assert.deepEqual(jars.lines.map(l => [l.strain, l.lbs, l.size, l.cases, l.caseSize]),
  [['BLACK MAGIC', 10, '3.5g', 10, '1.5g'], ['SMOOTHIE', 12, '3.5g', null, '']]);
const test = tue.find(i => i.type === 'testing');
assert.equal(test.drop, 'NOV DROP 1');
assert.deepEqual(test.strains.map(s => s.strain), ['BLUEBANGER', 'TIDEBANGER', 'BLACK MAGIC']);
assert.ok(tue.some(i => i.type === 'orders' && i.drop === 'NOV DROP 1'), 'pickup names the drop');

const hv = wed.find(i => i.type === 'harvest');
assert.equal(hv.room, '1'); assert.equal(hv.site, '23RD');
assert.ok(wed.some(i => i.type === 'supply'));
assert.equal(wed.find(i => /STIIIZY/.test(i.title)).type, 'orders', 'a drop off is not a day off');
const puff = wed.find(i => /PUFFCON/.test(i.title));
assert.deepEqual(puff.sub, [{ strain: 'RIPTIDE', text: '1 LB' }, { strain: 'RIPTIDE', text: '2 LBS' }], 'strain rows fold into the task, typo alias applies');

// helpers
assert.deepEqual(PIPE.prerollQtys('5PK- 128 UNITS\n1G- 1362 UNITS'), [{ size: '5pk', n: 128, note: '' }, { size: '1g', n: 1362, note: '' }]);
assert.equal(PIPE.dropName('STAGE NABIS PICK UP FOR NOV PREROLL DROP'), 'NOV PREROLL DROP');
assert.equal(PIPE.strainKey('Zanganger'), 'ZANGBANGER');

// year rollover: December -> January
const roll = PIPE.parse('"DECEMBER, MONDAY 28TH",,TUESDAY 29TH,,WEDNESDAY 30TH,,THURSDAY 31ST,,JANUARY FRIDAY 1ST,,SATURDAY 2ND,,SUNDAY 3RD,\n' +
  '"JANUARY, MONDAY 4TH",,TUESDAY 5TH,,WEDNESDAY 6TH,,THURSDAY 7TH,,FRIDAY 8TH,,SATURDAY 9TH,,SUNDAY 10TH,');
assert.deepEqual(roll.map(x => x.start), ['2026-12-28', '2027-01-04']);

// supplies: header row found by name, site columns between PAR and Vendor, empty formula rows skipped
const supCsv = [
  'Column 1,ITEM,TOTAL QTY,STATUS,PAR ,23RD,25TH,PORTAL,VOID,Vendor ,NOTES',
  'Jar - 3.5g,JAR,53400,IN STOCK,"20,000",50352,3048,,,ZACK  - CHINA,50K JAR ORDER COMING',
  'Black Light - 3.5g - Label,LABEL,1200,IN STOCK,"5,000",,"1,200",,,CGA ,',
  'Zoza - 1.5g - Preroll Jar,PRE-LABELED JAR,2000,NOT REORDERING,3500,1600,400,,,ZACK  - CHINA,NO RE ORDER',
  'Preroll Papers - 1g,PREROLL,0,OOS,5000,0,0,,,ZACK  - CHINA,',
  'Lid - 1g,LIDS,40,Running Low,0,,40,,,,',
  'Smoothie - Bundle (10ct Box),BUNDLE,0,IN STOCK,,,,,6(1.5 LBS),,2 1/2 lbs per 10ct ',
  ',,0,,,,,,,,',
  ',,0,,,,,,,,',
].join('\n');
const sp = SUP.parse(supCsv, 'DISTRO SUPPLY');
assert.deepEqual(sp.sites, ['23RD', '25TH', 'PORTAL', 'VOID']);
assert.equal(sp.items.length, 6, 'empty formula rows are skipped');
const [jar, bl, zoza, papers, lid, bundle] = sp.items;
assert.deepEqual([jar.total, jar.par, jar.status, jar.at, jar.below, jar.row], [53400, 20000, 'IN STOCK', { '23RD': 50352, '25TH': 3048 }, false, 2]);
assert.equal(jar.vendor, 'ZACK - CHINA');
assert.deepEqual([bl.at['25TH'], bl.below], [1200, true], 'comma numbers parse; total under par is flagged');
assert.equal(zoza.below, false, 'an item no longer reordered is not flagged below par');
assert.deepEqual([papers.status, papers.below, papers.total], ['OOS', true, 0]);
assert.deepEqual([lid.cat, lid.status, lid.below], ['LID', 'RUNNING LOW', false], 'category alias; status normalised; PAR 0 = no par');
assert.deepEqual([bundle.at.VOID, bundle.raw.VOID, bundle.total, bundle.sum], [6, '6(1.5 LBS)', 0, 0], 'a text cell keeps its words');
const acc = SUP.parse('Column 1,ITEM,TOTAL QTY,STATUS,PAR ,23RD,25TH,PORTAL,MYLARS,Vendor ,NOTES\nWizzy Lego,ACCESSORY,1560,IN STOCK,,,,1560,,,', 'ACCESSORY SUPPLY');
assert.deepEqual([acc.sites[3], acc.items[0].par, acc.items[0].below], ['MYLARS', null, false]);
assert.equal(SUP.parse('nothing,here\n1,2', 'X'), null, 'a tab without the header row is refused');
// for editing: each item's row (0-based), the column of each header, its ITEM cell as written; the tab's headers as written
assert.deepEqual([jar.r, jar.cols['23RD'], jar.cols.PAR, jar.cols.NOTES, jar.catText, lid.catText], [1, 5, 4, 10, 'JAR', 'LIDS']);
assert.deepEqual([sp.headRow, sp.headers[4], sp.grid[1][0]], [0, 'PAR ', 'Jar - 3.5g']);

// ---------------- Week board model ----------------
// parser fixes: "5PK .7G PREROLL- 700", and "PREROLLS- ...: SMOOTHIE" naming the strain its lines are for
assert.deepEqual(PIPE.prerollQtys('5PK .7G PREROLL- 700'), [{ size: '5pk', n: 700, note: '' }]);
{
  const [it] = PIPE.structure([{ title: 'PREROLLS- GRIND, PRODUCE, PACKAGE (ADD VERIFICATION STICKER): SMOOTHIE', details: ['1G PREROLL- 500', '5PK .7G PREROLL- 700'] }]);
  assert.deepEqual(it.lines.map(l => [l.strain, l.size, l.n]), [['SMOOTHIE', '1g', 500], ['SMOOTHIE', '5pk', 700]]);
  const [j] = PIPE.structure([{ title: 'SORT/PACKAGE TO JARS (ADD VERIFICATION STICKER): TIDE', details: ['10 LBS- 3.5G (4-5 NUG MAX)'] }]);
  assert.equal(j.lines[0].lbsNote, '4-5 NUG MAX', 'jar notes are kept');
}

// crew lines -> one status per person
const crew = t => { const r = WEEK.parseCrew(t); return [Object.entries(r.people).map(([n, v]) => `${n} ${v.st}${v.note ? ' (' + v.note + ')' : ''}`).sort().join(', '), r.flag, r.unparsed]; };
assert.deepEqual(crew('LORENZO @ DISTRO'), ['LORENZO DISTRO', '', false]);
assert.deepEqual(crew('NOURI ON CALL FOR PORTAL WORK'), ['NOURI ON CALL (PORTAL WORK)', '', false]);
assert.deepEqual(crew('JUSTIN OFF / LORENZO OFF // DREA DISTRO LEAD'), ['DREA LEAD, JUSTIN OFF, LORENZO OFF', '', false]);
assert.deepEqual(crew('LORENZO OFF // JUSTIN DISTRO LEAD'), ['JUSTIN LEAD, LORENZO OFF', '', false]);
assert.deepEqual(crew('DISTRO OFF'), ['', 'DISTRO OFF', false]);
assert.deepEqual(crew('JUSTIN / DISTRO OFF'), ['JUSTIN OFF', 'DISTRO OFF', false]);
assert.deepEqual(crew('LORENZO / JUSTIN DISTRO'), ['JUSTIN DISTRO, LORENZO DISTRO', '', false]);
assert.deepEqual(crew('JUSTIN/NOURI/LORENZO OFF'), ['JUSTIN OFF, LORENZO OFF, NOURI OFF', '', false]);
assert.deepEqual(crew('LOREZNO & JUSTIN DISTRO'), ['JUSTIN DISTRO, LORENZO DISTRO', '', false]);
assert.deepEqual(crew('NO DISTRO WORK'), ['', 'NO DISTRO WORK', false]);
assert.deepEqual(crew('JUSTIN @ TRIM / LORENZO @ DISTRO'), ['JUSTIN TRIM, LORENZO DISTRO', '', false]);
assert.deepEqual(crew('LORENZO @ DISTRO w/ DREA, JORGE, THANH?'), ['DREA DISTRO, JORGE DISTRO, LORENZO DISTRO, THANH DISTRO', '', false]);
assert.deepEqual(crew('CARLOS OOO'), ['CARLOS OOO', '', false]);
assert.equal(WEEK.parseCrew('VIC - NY').unparsed, true, 'unknown wording is shown as written');
assert.deepEqual(crew('NO DISTRO WORK - JUSTIN / NOURI OFF'), ['JUSTIN OFF, NOURI OFF', 'NO DISTRO WORK', false], 'names after the team phrase take the next status');
assert.deepEqual(crew('NOURI OFF - CC & JUSTIN ON SCHEDULE'), ['NOURI OFF', '', true], 'a name is not a note; the line is shown as written');
assert.deepEqual(crew('THANKSGIVING - DISTRO OFF'), ['', 'DISTRO OFF', true], 'a holiday is not a person');
assert.equal(WEEK.parseCrew('CC ON CALL FOR PORTAL/DISTRO WORK IF NEED').unparsed, true, 'a status for nobody keeps the line visible');
// light counts stand apart from names; a number after a cross "x" is a pheno
assert.deepEqual(PIPE.parseStrainLines('(phenos) ZOZA x 2424\n2424 - 7 lights\nM8\n2424 x 2424 #2,9,26').map(l => l.n), [null, 7, null, null]);
// headlines lose dangling punctuation
assert.notEqual(WEEK.headline(PIPE.structure([{ title: 'NOURI & JUSTIN PRINT 3.5G  LABELS FOR PREROLLS, 3.5G & 1.5G BUDTENDER SAMPS', details: [] }])[0]).head.slice(-1), ',');
// testing keeps the sheet's words the parser could not place
{
  const it = PIPE.structure([{ title: 'TESTING SCHEDULED FOR 7 STRAINS :DARK MATTER, ZANGBANGER, LIMELIGHT, JUNGLE JUICE (TOAD VENOM) -- RUSH TESTING', details: [] }])[0];
  const M1 = WEEK.buildModel([{ start: '2026-03-23', days: [0, 1, 2, 3, 4, 5, 6].map(k => ({ date: PIPE.addDays('2026-03-23', k), dow: k, note: '', items: k ? [] : [it] })) }]);
  const card = WEEK.dayBoard(M1, '2026-03-23', { drops: new Map() }).cards[0];
  assert.ok(JSON.stringify(card).includes('RUSH TESTING'), 'RUSH TESTING is not dropped');
}
{
  const d = WEEK.crewDay({ note: 'LORENZO OOO', items: [{ type: 'crew', title: 'JUSTIN/NOURI/LORENZO OFF' }] });
  assert.deepEqual([d.people.LORENZO.st, d.people.JUSTIN.st, d.people.NOURI.st, d.flag], ['OOO', 'OFF', 'OFF', 'DISTRO OFF'], 'OOO beats OFF; all core crew off = distro off');
}

// headlines: the short bold line a bar leads with
const hl = (title, drop) => WEEK.headline(Object.assign(PIPE.structure([{ title, details: [] }])[0], drop ? { drop } : {}));
assert.deepEqual([hl('PREROLLS- GRIND, PRODUCE, PACKAGE, ADD BATCH LABEL (ADD VERIFICATION STICKER)').head, hl('PREROLLS- GRIND, PRODUCE, PACKAGE, ADD BATCH LABEL (ADD VERIFICATION STICKER)').detail],
  ['GRIND, PRODUCE, PACKAGE', ['ADD BATCH LABEL', 'ADD VERIFICATION STICKER']]);
assert.equal(hl('FINISH 5PK PREROLLS').head, 'FINISH 5-PACK PRE-ROLLS');
{
  const t = hl('TBD TESTING SCHEDULED FOR NOV DROP 2 -  ZANGBANGER, VOODOO, TEA PARTY (2 FACILITIES, 2 CHAIN OF CUSTODIES)');
  assert.deepEqual([t.head, t.tbd], ['TESTING SCHEDULED · NOV DROP 2', true]);
}
assert.deepEqual([hl('FINISH PREROLLS FOR TESTING !!!').head, hl('FINISH PREROLLS FOR TESTING !!!').urgent], ['FINISH PRE-ROLLS FOR TESTING', true]);
assert.equal(hl('NABISPICKUP - NOV DROP 1').head, 'NABIS PICKUP · NOV DROP 1');
assert.equal(hl('STAGE NABIS FOR NOV DROP 1').head, 'STAGE NABIS · NOV DROP 1');
assert.equal(hl('DCR - INSPECTION @ 25TH').head, 'DCR - INSPECTION @ 25TH', 'a one-word left part is not cut');
assert.equal(hl('#36 THE VOID - FINISH STICKERING GAS GIMLET').head, '#36 THE VOID');

// a made-up week shaped like the sheet's Oct 12 band: repeats on several days must become one bar each
{
  const rows2 = [blank()], hdrW = blank();
  ['OCTOBER, MONDAY 12TH', 'OCTOBER, TUESDAY 13TH', 'OCTOBER, WEDNESDAY 14TH', 'OCTOBER, THURSDAY 15TH', 'OCTOBER, FRIDAY 16TH',
    'OCTOBER, SATURDAY 17TH', 'OCTOBER,SUNDAY 18TH'].forEach((t, k) => { hdrW[k * 2] = t; });
  rows2.push(hdrW);
  const at = (r, day, task, detail) => { while (rows2.length <= r) rows2.push(blank()); rows2[r][day * 2] = task; rows2[r][day * 2 + 1] = detail; };
  const room2 = 'RIPTIDE 5.5\nKINGTIDE 1.5\nTIDEBANGER 3.5';
  at(2, 0, 'TRIM - JUSTIN', 'ROOM a @ 15TH - '); at(3, 0, '', 'ZANGBANGER 8\nM8 8');
  at(4, 0, 'NOURI ON CALL FOR PORTAL WORK', '');
  at(5, 0, 'PREROLLS- GRIND, PRODUCE, PACKAGE, ADD BATCH LABEL (ADD VERIFICATION STICKER)', '');
  at(6, 0, 'BLUEBANGER', '5PK .7G -- 500'); at(7, 0, '', '1G PREROLL- 450');
  at(8, 0, 'TIDE', '5PK .7G -- 700'); at(9, 0, '', '1G PREROLL- 700');
  at(10, 0, 'PICK SELF DISTRO ORDERS', '');
  at(2, 1, 'JUSTIN OFF / LORENZO OFF // DREA DISTRO LEAD', '');
  at(3, 1, 'TIDE', '5PK .7G -- 700'); at(4, 1, '', '1G PREROLL- 700');
  at(5, 1, 'WIZZY', '5PK .7G -- 600');
  at(6, 1, 'PICK SELF DISTRO ORDERS', '');
  at(2, 2, 'BLUEBANGER', '5PK .7G -- 500'); at(3, 2, '', '1G PREROLL- 450');
  at(4, 2, 'TIDE', '5PK .7G -- 700'); at(5, 2, '', '1G PREROLL- 700');
  at(6, 2, 'NABIS PICKUP', '');
  at(2, 3, 'TRIM - JUSTIN', 'ROOM 2 @ 25TH - '); at(3, 3, '', room2);
  at(4, 3, 'PREROLLS- GRIND, PRODUCE, PACKAGE, ADD BATCH LABEL (ADD VERIFICATION STICKER)', '');
  at(2, 4, 'TRIM - JUSTIN', 'ROOM 2 @ 25TH - '); at(3, 4, '', room2);
  at(4, 4, 'FINISH 5PK PREROLLS', '');
  at(5, 4, 'BLUEBANGER', '5PK .7G -- 500'); at(6, 4, '', '1G PREROLL- 450');
  at(7, 4, 'TBD TESTING SCHEDULED FOR NOV DROP 2 -  ZANGBANGER, VOODOO', '');
  at(2, 5, 'DISTRO OFF', ''); at(3, 5, 'TRIM - JUSTIN', 'ROOM 2 @ 25TH - '); at(4, 5, '', room2);
  at(2, 6, 'JUSTIN / DISTRO OFF', '');
  const toCsv = rs => rs.map(r => r.map(c => /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(',')).join('\n');
  const wks = PIPE.parse(toCsv(rows2));
  const M = WEEK.buildModel(wks);
  const B = WEEK.buildBoard(M, '2026-10-12', { today: '2026-10-15', summary: WEEK.summarize(wks[0]), drops: new Map() });
  const lane = id => B.lanes.find(l => l.id === id);
  const span = b => b.a === b.b ? WEEK.DOWS[b.a] : `${WEEK.DOWS[b.a]}-${WEEK.DOWS[b.b]}`;
  const rowSpans = (id, key) => lane(id).rows.find(r => r.key === key).tracks.flat().map(span).join(' ');
  assert.equal(rowSpans('trim', '15TH|A'), 'MON');
  assert.equal(rowSpans('trim', '25TH|2'), 'THU-SAT', 'a room trimmed three days running is one bar');
  assert.equal(lane('trim').total, '2 rooms · 26.5 lights');
  assert.deepEqual(lane('prerolls').headTracks.flat().map(b => `${span(b)} ${b.head}`), ['MON-THU GRIND, PRODUCE, PACKAGE', 'FRI FINISH 5-PACK PRE-ROLLS'],
    'strain-only days take the instruction from Monday');
  assert.equal(rowSpans('prerolls', 'TIDE'), 'MON-WED');
  assert.equal(rowSpans('prerolls', 'BLUEBANGER'), 'MON WED FRI', 'a gap shows as separate blocks');
  assert.equal(rowSpans('prerolls', 'WIZZY'), 'TUE');
  const nl = id => lane('prerolls').rows.find(r => r.key === id).notListed;
  assert.deepEqual([nl('BLUEBANGER'), nl('TIDE'), nl('WIZZY')], [[3], [3], []], 'Thursday lists no strains: hatch only the strains listed next to it');
  assert.equal(lane('prerolls').total, '3 strains listed · 1,800 5-packs · 1,150 1g');
  assert.deepEqual(lane('orders').headTracks.flat().map(b => `${span(b)} ${b.head}`), ['MON-TUE PICK SELF DISTRO ORDERS', 'WED NABIS PICKUP']);
  const t = lane('testing').headTracks.flat()[0];
  assert.deepEqual([span(t), t.head, t.tbd], ['FRI', 'TESTING SCHEDULED · NOV DROP 2', true]);
  const justin = lane('crew').rows.find(r => r.key === 'JUSTIN').tracks.map(tr => tr.map(b => `${span(b)} ${b.head}`).join(' | '));
  assert.deepEqual(justin, ['TUE OFF | SUN OFF', 'MON TRIM ROOM A @ 15TH | THU-SAT TRIM ROOM 2 @ 25TH']);
  assert.deepEqual(B.days.map(d => d.flag), ['', '', '', '', '', 'DISTRO OFF', 'DISTRO OFF']);
  assert.deepEqual(B.days.map(d => d.tasks), [3, 2, 2, 2, 3, 1, 0], 'strain rows fold into one pre-roll task per day');
  // the day view
  const tue = WEEK.dayBoard(M, '2026-10-13', { drops: new Map() }).cards.find(c => c.lane === 'prerolls');
  assert.deepEqual(tue.changes.map(c => `${c.kind} ${c.strain}`), ['add WIZZY', 'gone BLUEBANGER']);
  assert.equal(tue.inheritedFrom, '2026-10-12');
  assert.deepEqual(tue.table.total, { '5pk': 1300, '1g': 700 });
  const thu = WEEK.dayBoard(M, '2026-10-15', { drops: new Map() });
  const thuPre = thu.cards.find(c => c.lane === 'prerolls');
  assert.deepEqual([thuPre.n, thuPre.m, thuPre.borrowedFrom], [4, 5, '2026-10-14'], 'no list on Thursday: show Wednesday\'s, labelled');
  const thuTrim = thu.cards.find(c => c.lane === 'trim');
  assert.deepEqual([thuTrim.n, thuTrim.m, thuTrim.range], [1, 3, 'THU – SAT']);
}

// the lane buttons (beta): what a link's &lanes= opens, and what a press does
{
  assert.deepEqual(WEEK.pickLanes('prerolls,jars,bogus,jars'), ['jars', 'prerolls'], 'board order, no repeats, unknown names dropped');
  assert.deepEqual(WEEK.pickLanes(' Testing , ORDERS'), ['testing', 'orders']);
  assert.deepEqual(WEEK.pickLanes(''), [], 'none picked: everything shows');
  assert.deepEqual(WEEK.pickLanes(null), []);
  assert.deepEqual(WEEK.pickLanes(WEEK.LANES.join(',')), [], 'every lane picked is the same as none');
  assert.deepEqual(WEEK.toggleLane([], 'testing'), ['testing']);
  assert.deepEqual(WEEK.toggleLane(['testing'], 'jars'), ['jars', 'testing']);
  assert.deepEqual(WEEK.toggleLane(['jars', 'testing'], 'jars'), ['testing']);
  assert.deepEqual(WEEK.toggleLane(['testing'], 'testing'), [], 'the last one off shows everything again');
  assert.deepEqual(WEEK.toggleLane(WEEK.LANES.filter(l => l !== 'crew'), 'crew'), [], 'pressing the last lane left is everything');
  assert.ok(WEEK.LANES.every(l => WEEK.laneShown([], l)), 'nothing picked shows every lane');
  assert.ok(WEEK.laneShown(['supplies'], 'supply') && WEEK.laneShown(['supplies'], 'labels') && WEEK.laneShown(['supplies'], 'other'),
    'supply, labels and other items sit in Supplies & other');
  assert.ok(WEEK.laneShown(['jars'], 'jars') && !WEEK.laneShown(['jars'], 'prerolls') && !WEEK.laneShown(['jars'], 'crew'));
}

// the month view (beta): a month's week rows, Monday first, and moving by months
{
  assert.deepEqual(WEEK.monthWeeks('2026-11'), ['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'],
    'Nov 1 2026 is a Sunday and Nov 30 a Monday: six rows');
  assert.deepEqual(WEEK.monthWeeks('2027-02'), ['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22'], 'Feb 2027 starts on a Monday and fills four rows');
  assert.deepEqual(WEEK.monthWeeks('2026-12'), ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
  for (const ym of ['2026-01', '2026-02', '2026-05', '2026-08', '2026-10', '2027-03', '2028-02']) {
    const ws = WEEK.monthWeeks(ym);
    assert.ok(ws.length >= 4 && ws.length <= 6 && ws.every(w => WEEK.dowIdx(w) === 0), `${ym}: 4 to 6 Mondays`);
    const [y, m] = ym.split('-').map(Number), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const covered = ws.flatMap(w => Array.from({ length: 7 }, (_, k) => PIPE.addDays(w, k))).filter(d => d.startsWith(ym));
    assert.equal(covered.length, days, `${ym}: every day of the month is in exactly one row`);
  }
  assert.deepEqual([WEEK.monthWeeks('2026-13'), WEEK.monthWeeks(''), WEEK.monthWeeks('Nov')], [[], [], []], 'a bad month gives no rows');
  assert.deepEqual([WEEK.addMonths('2026-11', 1), WEEK.addMonths('2026-12', 1), WEEK.addMonths('2027-01', -1), WEEK.addMonths('2026-11', -12)],
    ['2026-12', '2027-01', '2026-12', '2025-11']);
  // a month row is the board's own week: a run that crosses Sunday continues on the next row
  const rows3 = [blank()], hd = blank();
  ['OCTOBER, MONDAY 26TH', 'OCTOBER, TUESDAY 27TH', 'OCTOBER, WEDNESDAY 28TH', 'OCTOBER, THURSDAY 29TH', 'OCTOBER, FRIDAY 30TH',
    'OCTOBER, SATURDAY 31ST', 'NOVEMBER, SUNDAY 1ST'].forEach((t, k) => { hd[k * 2] = t; });
  rows3.push(hd);
  const hd2 = blank();
  ['NOVEMBER, MONDAY 2ND', 'NOVEMBER, TUESDAY 3RD', 'NOVEMBER, WEDNESDAY 4TH', 'NOVEMBER, THURSDAY 5TH', 'NOVEMBER, FRIDAY 6TH',
    'NOVEMBER, SATURDAY 7TH', 'NOVEMBER, SUNDAY 8TH'].forEach((t, k) => { hd2[k * 2] = t; });
  const at3 = (r, day, task, detail) => { while (rows3.length <= r) rows3.push(blank()); rows3[r][day * 2] = task; rows3[r][day * 2 + 1] = detail; };
  at3(2, 5, 'TESTING SCHEDULED FOR NOV DROP 1 - BLUEBANGER', ''); at3(2, 6, 'TESTING SCHEDULED FOR NOV DROP 1 - BLUEBANGER', '');
  rows3.push(blank(), hd2);
  const r2 = rows3.length;
  at3(r2, 0, 'TESTING SCHEDULED FOR NOV DROP 1 - BLUEBANGER', '');
  const toCsv3 = rs => rs.map(r => r.map(c => /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(',')).join('\n');
  const wks3 = PIPE.parse(toCsv3(rows3));
  assert.deepEqual(wks3.map(w => w.start), ['2026-10-26', '2026-11-02']);
  const M3 = WEEK.buildModel(wks3);
  const [row1, row2] = WEEK.monthWeeks('2026-11').slice(0, 2).map(ws => WEEK.buildBoard(M3, ws, { today: '2026-11-10', summary: { jars: [], pre: [] }, drops: new Map() }));
  const t1 = row1.lanes.find(l => l.id === 'testing').headTracks.flat()[0], t2 = row2.lanes.find(l => l.id === 'testing').headTracks.flat()[0];
  assert.deepEqual([t1.a, t1.b, t1.contL, t1.contR, t2.a, t2.b, t2.contL, t2.contR], [5, 6, false, true, 0, 0, true, false],
    'Sat-Mon testing: Sat-Sun on the first row, carried on to Monday on the next');
  console.log('lane buttons and month view: &lanes= reads in board order, presses toggle, every month has 4 to 6 Monday rows, runs carry across rows');
}

// the Batches view: batch codes, statuses, item names and grouping, as the Batch Label Sheet writes them
{
  const dc = c => { const d = BAT.decode(c); return [d.room, d.site, d.harvest].join(' '); };
  assert.equal(dc('F2-BM-9126-S'), 'F2 23RD 2026-09-01');
  assert.equal(dc('FA-Z-10226-I'), 'FA 15TH ', '10226 reads as 10/2 or 1/02: no harvest guessed');
  assert.equal(dc('F1-BB-92226-S'), 'F1 23RD 2026-09-22');
  assert.equal(dc('V-92226-S-5PK'), ' 23RD 2026-09-22', 'a code that starts with the strain has no room');
  assert.equal(dc('B- LL-31726-I'), 'B 15TH 2026-03-17');
  assert.equal(dc('A-A-8426-I'), 'A 15TH 2026-08-04', 'room A, strain A (Antidote)');
  assert.equal(dc('F1-82426-A-F'), 'F1 25TH 2026-08-24', 'strain after the date; the last site letter wins');
  assert.equal(dc('F1-BL-42026.7-F'), 'F1 25TH 2026-04-20');
  assert.equal(dc('F2-BM-92826-O'), 'F2 OLYMPIC 2026-09-28');
  assert.equal(dc('F3-ZB-10232025'), 'F3  2025-10-23', 'old MMDDYYYY codes carry no site');
  assert.equal(dc('F1-121725ZB'), 'F1  ', 'digits run into letters: nothing read');
  assert.equal(dc(''), '  ');
  assert.equal(BAT.codeDate('242026'), null, 'a typo date is not guessed');

  assert.deepEqual(['PACKAGING', 'Awaiting pkg / labeling', 'waiting on coa', 'WAITING FOR TESTING ', 'Failed testing', 'DONE', 'QA HOLD', '']
    .map(BAT.statusKey), ['PACKAGING', 'AWAITING PKG/LABELING', 'WAITING FOR COA', 'WAITING FOR TESTING', 'FAILED TESTING', 'DONE', 'QA HOLD', '']);
  assert.equal(BAT.info('QA HOLD').label, 'Qa hold');
  assert.deepEqual(['FLOWER', '5PK', '1G', '1.0G PREROLL', '1.5g prerolls', '.7g prerolls', 'Infused cone'].map(BAT.itemLabel),
    ['Flower', '5-pack', '1g pre-roll', '1g pre-roll', '1.5g pre-rolls', '0.7g pre-rolls', 'Infused cone']);

  const row = (sheet_row, status, extra = {}) => ({ sheet_row, status, finished: false, strain: 'TIDE', ...extra });
  const g = BAT.groups([
    row(3, 'WAITING FOR TESTING'), row(4, 'WAITING FOR TESTING'), row(14, 'AWAITING PKG/LABELING'), row(24, 'NOT STARTED'),
    row(30, 'PACKAGING'), row(31, 'PACKAGING'), row(23, 'LABELING BATCH INFO'), row(33, 'DONE'), row(35, 'QA HOLD'),
    row(234, 'DONE', { finished: true, package_date: '2026-10-02' }), row(238, 'DONE', { finished: true, package_date: '2026-10-02' }),
    row(220, 'FAILED TESTING', { finished: true, nabis_date: '2026-09-28' }), row(150, 'DONE', { finished: true, coa_date: '2026-10-05' }),
  ]);
  assert.deepEqual(g.map(x => `${x.label} ${x.rows.map(r => r.sheet_row).join(',')}`), [
    'Packaging 30,31', 'Labeling batch info 23', 'Awaiting packaging & labeling 14', 'Qa hold 35',
    'Waiting for testing 3,4', 'Not started 24', 'Finished 33,150,238,234,220'],
    'work in progress first, sheet order inside a group; DONE above the divider leads Finished; then newest first');
  assert.equal(BAT.lastDate({ harvest_date: '2026-08-03', package_date: '2026-09-15', nabis_date: '2026-09-30' }), '2026-09-30');
}

// plan vs actual: tracker task names and units, runs from the sheet, the batch sheet matched to runs
{
  const k = t => { const x = ACT.taskKind(t); return [x.prod, x.step, x.market].join(' '); };
  assert.equal(k('5pk (.7g) pre-roll produced(rec)'), '5pk made rec');
  assert.equal(k('5pk (.7g) pre-roll labeled (post COA)(rec)'), '5pk label2 rec');
  assert.equal(k('1g pre-roll labeled (pre COA)(rec)'), '1g label1 rec');
  assert.equal(k('1.5g pre-roll produced (rec)'), '1.5g made rec');
  assert.equal(k('1.5g budtender samples (packaged)(rec)'), 'bud made rec');
  assert.equal(k('3.5g jar packed (rec)'), 'jar made rec');
  assert.equal(k('3.5g jar labeled (void)'), 'jar label void');
  assert.equal(k('3.5g pouch prepped (void)'), 'pouch prep void');
  assert.equal(k('General packaging activities'), '  rec');
  assert.equal(ACT.taskKind('Lunch').rest, true);
  assert.equal(ACT.taskKind('Breaking down 18 Pallets').rest, false, 'breaking down pallets is work, not a break');
  assert.equal(ACT.units({ packaged: 800, labeled: 0 }, 'label'), 800, 'a count typed in the other column still counts');
  assert.equal(ACT.units({ packaged: 128, labeled: 128 }, 'made'), 128);
  const days = ACT.byDay([
    { work_date: '2026-10-14', task: '5pk (.7g) pre-roll produced(rec)', people: 8, hours: 8.15, packaged: 3400, labeled: 0, begin_at: '08:00:00' },
    { work_date: '2026-10-14', task: '5pk (.7g) pre-roll produced(rec)', people: 2, hours: 1, packaged: 3, labeled: 0, begin_at: '16:10:00' },
    { work_date: '2026-10-14', task: 'Lunch', people: 8, hours: 0.5, packaged: 0, labeled: 0, begin_at: '12:00:00' }]);
  const d = days.get('2026-10-14'), p = d.prods['5pk'];
  assert.deepEqual([p.sticks, p.made, Math.round(p.madePh * 10) / 10], [3403, 680.6, 67.2], '5-pack sticks are added first, then divided by 5');
  assert.equal(Math.round(d.ph * 10) / 10, 67.2, 'a lunch row stays out of the day\'s person-hours');

  assert.deepEqual(['PREROLLS FOR CARLOS- GRIND', 'FINISH PREROLLS FOR CARLOS / REC', 'MAKE PREROLLS FOR EVENT  - CUSTOM LABELS',
    'MAKE 200 TIDEBANGER PREOLLS FOR TORCHES PARTY', 'MAKE PREROLLS FOR CA- 1G PREROLLS', 'FINISH PREROLLS FOR REC',
    'PREROLLS- START GRINDING FOR PREROLLS', 'PREROLLS- GRIND, PRODUCE, PACKAGE', 'TESTING SCHEDULED FOR NOV DROP 1'].map(ACT.jobOf),
    ['CARLOS', 'CARLOS', 'EVENT', 'TORCHES PARTY', '', '', '', '', '']);

  // runs: a weekend gap joins when the list carries on; a new jar list a weekend later is its own run; side jobs stay out
  const it = (type, title, lines) => ({ type, title, lines });
  const pr = (strain, n5, n1) => [{ strain, size: '5pk', n: n5 }, { strain, size: '1g', n: n1 }];
  const wk = (start, byDate) => ({ start, days: Object.entries(byDate).map(([date, items]) => ({ date, items })) });
  const weeks = [
    wk('2026-10-05', {
      '2026-10-07': [it('prerolls', 'PREROLLS- GRIND', [...pr('TIDE', 700, 700), ...pr('VOODOO', 500, 400)])],
      '2026-10-08': [it('prerolls', 'PREROLLS- GRIND', [...pr('TIDE', 700, 700), ...pr('VOODOO', 500, 400)])],
      '2026-10-10': [it('prerolls', 'PREROLLS- GRIND', pr('TIDE', 700, 650)), it('prerolls', 'PREROLLS FOR CARLOS', pr('M8', 128, 454))] }),
    wk('2026-10-12', {
      '2026-10-12': [it('prerolls', 'PREROLLS- GRIND', pr('TIDE', 700, 650))],
      '2026-10-13': [it('prerolls', 'Pre-rolls', [{ strain: 'WIZZY', size: '5pk', n: 600 }])],
      '2026-10-15': [it('prerolls', 'PREROLLS- GRIND', [])],
      '2026-10-19': [it('jars', 'Package to jars', [{ strain: 'SMOOTHIE', lbs: 10, cases: 10 }])],
      '2026-10-20': [it('jars', 'Package to jars', [{ strain: 'SMOOTHIE', lbs: 10, cases: 10 }])] }),
    wk('2026-10-26', { '2026-10-26': [it('jars', 'Package to jars', [{ strain: 'NEBULA', lbs: 8, cases: 5 }])] }),
  ];
  const runs = ACT.runs(weeks, 'prerolls');
  assert.equal(runs.length, 1, 'Oct 7-15 is one pre-roll run across the weekend and the empty-list day');
  const r = runs[0];
  assert.deepEqual([r.start, r.end, r.days.length], ['2026-10-07', '2026-10-15', 6]);
  assert.deepEqual([...r.plan.keys()], ['TIDE|5pk', 'TIDE|1g', 'VOODOO|5pk', 'VOODOO|1g', 'WIZZY|5pk'], 'the plan is every strain and size listed, never a sum over days');
  assert.deepEqual([r.plan.get('TIDE|1g').n, r.plan.get('TIDE|1g').firstN], [650, 700], 'a changed amount keeps the latest and remembers the first');
  assert.deepEqual(r.side.map(x => `${x.job} ${x.strain} ${x.size}`), ['CARLOS M8 5pk', 'CARLOS M8 1g'], 'a job for Carlos is kept out of the plan');
  assert.deepEqual(ACT.runs(weeks, 'jars').map(x => `${x.start}..${x.end}`), ['2026-10-19..2026-10-20', '2026-10-26..2026-10-26'], 'new jar strains a weekend later start a new run');

  // the batch sheet: counted rows by strain and size; packaging or not started is not counted
  const bat = [
    { strain: 'Tide', item: '5PK', package_date: '2026-10-14', total_units: 700, status: 'LABELING BATCH INFO' },
    { strain: 'TIDE', item: '1G', package_date: '2026-10-14', total_units: null, status: 'NOT STARTED' },
    { strain: 'VOODOO', item: '5PK', package_date: '2026-10-14', total_units: 500, status: 'WAITING FOR TESTING' },
    { strain: 'VOODOO', item: '1G', package_date: '2026-10-14', total_units: 120, status: 'PACKAGING' },
    { strain: 'BLACK LIGHT', item: '5PK', package_date: '2026-10-14', total_units: 300, status: 'DONE' },
    { strain: 'SMOOTHIE', item: 'FLOWER', package_date: '2026-10-21', total_units: 1139, budtender_units: 150, status: 'DONE' },
  ];
  const tasks = [
    { work_date: '2026-10-07', task: '5pk (.7g) pre-roll produced(rec)', people: 6, hours: 5.25, packaged: 2500, labeled: 0 },
    { work_date: '2026-10-08', task: '1g pre-roll produced (rec)', people: 6, hours: 4, packaged: 700, labeled: 0 },
    { work_date: '2026-10-17', task: '5pk (.7g) pre-roll produced(rec)', people: 6, hours: 1, packaged: 100, labeled: 0 },
    { work_date: '2026-10-04', task: '1g pre-roll produced (rec)', people: 6, hours: 1, packaged: 50, labeled: 0 },
    { work_date: '2026-10-21', task: '5pk (.7g) pre-roll produced(rec)', people: 6, hours: 1, packaged: 999, labeled: 0 },
    { work_date: '2026-10-21', task: 'General packaging activities', people: 6, hours: 1, packaged: 0, labeled: 0 },
    { work_date: '2026-10-07', task: 'General packaging activities', people: 4, hours: 1, packaged: 0, labeled: 0 },
    { work_date: '2026-10-28', task: '5pk (.7g) pre-roll labeled (post COA)(rec)', people: 5, hours: 3, packaged: 0, labeled: 1200 },
  ];
  // lab turnaround and the expected results date on the Batches view
  {
    const labs = [{ sent_date: '2026-10-01', completed: '2026-10-07' }, { sent_date: '2026-10-02', collected: '2026-10-03', completed: '2026-10-08' },
      { sent_date: '2026-10-05', completed: '2026-10-12' }, { collected: '2026-10-10', completed: '2026-10-15' }, { sent_date: '2026-10-20' }, null];
    const t = BAT.turnaround(labs);
    assert.deepEqual([t.n, t.sent, t.sent90, t.nColl, t.coll], [3, 6, 7, 2, 5], 'days from sending (and from collection) to the COA, middle and 9 in 10');
    assert.deepEqual(BAT.expectedCoa({ sent_date: '2026-10-20' }, null, t, '2026-10-24'), { date: '2026-10-26', from: '2026-10-20', basis: 'sent', days: 6, late: 0 });
    assert.equal(BAT.expectedCoa({ sent_date: '2026-10-20T00:00:00' }, null, t, '2026-10-29').late, 3, 'three days past the expected day');
    assert.deepEqual(BAT.expectedCoa({ collected: '2026-10-21' }, null, t, '2026-10-22'), { date: '2026-10-26', from: '2026-10-21', basis: 'collected', days: 5, late: 0 });
    assert.equal(BAT.expectedCoa(null, '2026-10-20', t, '2026-10-21').date, '2026-10-25', "the sheet's TEST DATE is the collection day");
    assert.deepEqual([BAT.expectedCoa(null, null, t, '2026-10-21'), BAT.expectedCoa({ sent_date: '2026-10-20' }, null, null, '2026-10-21')], [null, null], 'nothing to count from');
    assert.equal(BAT.turnaround([]).sent, null);
  }
  // the Vapes band: vape lab results with no sheet row, one group per lab order, newest order first
  {
    const V = (id, uid, o = {}) => Object.assign({ metrc_uid: uid, sample_id: id, product_type: 'Vape', matrix: 'Concentrates & Extracts', source: 'coa',
      collected: '2026-11-09', received: '2026-11-10', completed: '2026-11-13', result: 'Pass', producer: 'Factory Ventures LLC' }, o);
    const labs = [
      V('2611EXL9561.37775', '1A4060300087B1A000000102', { strain: 'Brain Freeze' }),
      V('2611EXL9561.37774', '1A4060300087B1A000000101', { strain: 'POTION', result: 'Fail' }),
      V('2609EXL7843.31404', '1A4060300087B19000000507', { strain: 'TIDE', collected: '2026-09-23', received: '2026-09-24', completed: '2026-09-28' }),
      V('2609EXL7843.31405', '1A4060300087B19000000505', { strain: 'DARK MATTER', collected: '2026-09-23', completed: '2026-09-28', producer: 'Other Co' }),
      V('2611EXL9600.1', '1A4060300087B1A000000200', { product_type: null, matrix: 'Concentrates & Extracts' }),   // no Type: the Matrix decides
      { metrc_uid: '1A406030005660A000006051', sample_id: '2610EXL9180.36298', product_type: 'Bulk Flower', matrix: 'Plant', completed: '2026-11-03' },
      { metrc_uid: '1A406030005660A000005918', sample_id: '2610EXL8908.35347', product_type: 'Preroll', matrix: 'Plant', completed: '2026-10-27' },
      V('2611EXL9561.37776', '1A4060300087B1A000000103', { strain: 'WIZARD OG' }),   // a vape Victoria did put on the sheet
      { metrc_uid: '1A406030005660A000009999', source: 'metrc', sent_date: '2026-11-12' },   // a sample still out: no COA, no type
      null,
    ];
    assert.deepEqual(labs.map(BAT.isVape), [true, true, true, true, true, false, false, true, false, false]);
    const g = BAT.vapes(labs, [{ metrc_uid: '1A4060300087B1A000000103' }, { metrc_uid: '1A406030005660A000006051' }, {}]);
    assert.deepEqual(g.map(o => o.order), ['2611EXL9600', '2611EXL9561', '2609EXL7843'], 'newest results first, then the newer order');
    assert.deepEqual(g[1].rows.map(x => x.strain), ['POTION', 'Brain Freeze'], "the lab's sample order; the vape on the sheet stays with its sheet row");
    assert.deepEqual([g[1].completed, g[1].collected, g[1].received, g[1].producer, g[1].failed], ['2026-11-13', '2026-11-09', '2026-11-10', 'Factory Ventures LLC', 1]);
    assert.equal(g[2].producer, '', 'two makers in one order: none named');
    assert.deepEqual(BAT.vapes([], []), []);
    assert.deepEqual(BAT.vapes(labs.filter(x => x && !BAT.isVape(x)), []), [], 'flower and pre-roll results never make the band');
    assert.equal(BAT.turnaround(labs.filter(x => x && !BAT.isVape(x))).nColl, 0, 'vapes stay out of the flower turnaround');
  }
  // the Lab results box at the top of Batches: what came back lately (per lab order) and what is still out (per day sent)
  {
    const sheet = [
      { metrc_uid: '1A406030005660A000006051', strain: 'TIDE', item: 'FLOWER', status: 'AWAITING PKG/LABELING' },
      { metrc_uid: '1A406030005660A000005918', strain: 'BLACK MAGIC', item: '5PK', status: 'DONE', finished: true },
      { metrc_uid: '1A406030005660A000006800', strain: 'ANTIDOTE', item: 'FLOWER', status: 'WAITING FOR COA' },
      { metrc_uid: '1A406030005660A000006801', strain: 'NEBULA', item: 'FLOWER', status: 'WAITING FOR COA', coa_date: '2026-11-12' },   // typed in already
      { metrc_uid: '1A406030005660A000006802', strain: 'WIZZY', item: '1G', status: 'WAITING FOR COA' },
    ];
    const labs = [
      { metrc_uid: '1A4060300087B1A000000101', sample_id: '2611EXL9561.37774', strain: 'POTION', product_type: 'Vape', completed: '2026-11-13', result: 'Pass' },
      { metrc_uid: '1A4060300087B1A000000102', sample_id: '2611EXL9561.37775', strain: 'Brain Freeze', product_type: 'Vape', completed: '2026-11-13', result: 'Fail' },
      { metrc_uid: '1A406030005660A000006051', sample_id: '2610EXL9180.36298', product_type: 'Bulk Flower', completed: '2026-11-03', result: 'Pass' },
      { metrc_uid: '1A406030005660A000005918', sample_id: '2610EXL8908.35347', product_type: 'Preroll', completed: '2026-10-27', result: 'Pass' },   // 17 days ago
      { metrc_uid: '1A406030005660A000009999', sample_id: '2611EXL9700.1', product_type: 'Bulk Flower', completed: '2026-11-12', result: 'Pass' },   // not on the sheet
      { metrc_uid: '1A406030005660A000006800', source: 'metrc', sent_date: '2026-11-12' },
      { metrc_uid: '1A406030005660A000006801', source: 'metrc', sent_date: '2026-11-12' },
      { metrc_uid: '1A406030005660A000006802', source: 'metrc', sent_date: '2026-11-12' },
      null,
    ];
    const N = BAT.labNews(labs, sheet, '2026-11-13');
    assert.deepEqual(N.back.map(o => [o.order, o.date, o.items.map(i => i.kind).join(','), o.passed, o.failed]),
      [['2611EXL9561', '2026-11-13', 'vape,vape', 1, 1], ['sheet:2026-11-12', '2026-11-12', 'flower', 0, 0], ['2610EXL9180', '2026-11-03', 'flower', 1, 0]],
      'newest first; a COA date typed on the sheet counts; older than 2 weeks and off-sheet flower left out');
    assert.deepEqual(N.out.map(g => [g.sent, g.items.map(i => i.strain + ':' + i.kind).join(',')]), [['2026-11-12', 'ANTIDOTE:flower,WIZZY:preroll']],
      'samples still out; one whose COA is already on the sheet is not');
    assert.deepEqual(BAT.labNews([], sheet.filter(r => !r.coa_date), '2026-11-13'), { back: [], out: [] });
    // a result typed on the sheet before the lab job has its COA still counts as back, on the sheet's COA date
    const typed = BAT.labNews(labs, sheet.map(r => r.strain === 'ANTIDOTE' ? { ...r, coa_date: '2026-11-13', thc: 27.1 } : r), '2026-11-13');
    assert.deepEqual(typed.back.map(o => [o.order, o.items.map(i => i.strain + ':' + i.result).join(',')]),
      [['sheet:2026-11-13', 'ANTIDOTE:Pass'], ['2611EXL9561', 'POTION:Pass,Brain Freeze:Fail'], ['sheet:2026-11-12', 'NEBULA:'], ['2610EXL9180', 'TIDE:Pass']]);
    assert.deepEqual(typed.out.map(g => g.items.map(i => i.strain).join(',')), ['WIZZY'], 'and it leaves "At the lab"');
  }
  // Batch V2's testing bubbles reuse the Batches page's rules: labKind is labNews' own (hoisted), labDays the track's
  // priority, coaOutlook pickupCoa's drawing rule
  {
    assert.deepEqual([{ product_type: 'Vape' }, { product_type: 'Preroll' }, { product_type: 'Bulk Flower' }].map(x => BAT.labKind(x, null)), ['vape', 'preroll', 'flower']);
    assert.equal(BAT.labKind({}, { item: '5PK' }), 'preroll', 'an untyped COA goes by the sheet item');
    assert.equal(BAT.labKind(null, { item: 'FLOWER' }), 'flower', 'no lab row: the sheet item');
    assert.deepEqual(BAT.labDays({ sent_date: '2026-10-27', collected: '2026-10-28', completed: '2026-11-03', result: 'Pass' }, null),
      { sent: '2026-10-28', sentFrom: 'collected', back: '2026-11-03', backFrom: 'lab', resIn: true, result: 'Pass', retest: false });
    assert.deepEqual(['sent', 'sentFrom', 'back', 'backFrom'].map(k => BAT.labDays({ collected: '2026-10-28', completed: '2026-11-02' }, { test_date: '2026-10-28', coa_date: '2026-11-03' })[k]),
      ['2026-10-28', 'sheet', '2026-11-03', 'sheet'], 'the sheet first, as the Batches track');
    assert.equal(BAT.labDays({ sent_date: '2026-11-12' }, null).sentFrom, 'sent');
    assert.equal(BAT.labDays({ sent_date: '2026-11-12' }, null).resIn, false);
    assert.deepEqual(['result', 'retest'].map(k => BAT.labDays({ result: 'Pass', completed: '2026-11-03' }, { status: 'FAILED TESTING' })[k]), ['Fail', true], "the sheet's fail stands (pickupCoa)");
    assert.equal(BAT.labDays(null, { coa_url: 'x' }).resIn, true);
    assert.equal(BAT.labDays(null, { coa_url: 'x' }).back, '', 'a link with no date: results in, no day');
    assert.equal(BAT.labDays(null, { thc: 30.1, coa_date: '2026-10-06' }).result, 'Pass', 'a THC on the sheet is a pass');
    const t = { n: 30, sent: 6, sent90: 7, nColl: 30, coll: 5 };
    const out = d => BAT.coaOutlook(BAT.expectedCoa({ sent_date: '2026-11-12' }, null, t, d), t, d);
    assert.deepEqual(out('2026-11-15'), { expected: '2026-11-18', date: '2026-11-18', p90: '2026-11-19', over: 0, stuck: false, basis: 'sent', from: '2026-11-12', days: 6 });
    assert.deepEqual(['2026-11-19', '2026-11-20'].map(d => [out(d).date, out(d).over, out(d).stuck]), [['2026-11-19', 1, false], ['2026-11-20', 2, true]],
      'past the expected day: at today; late only past the 9-in-10 day');
    assert.equal(BAT.coaOutlook(BAT.expectedCoa({ collected: '2026-11-01' }, null, t, '2026-11-08'), t, '2026-11-08').stuck, true, 'no 9-in-10 day: 2 days over is late');
    assert.equal(BAT.coaOutlook(null, t, '2026-11-08'), null);
  }
  // the Test date's order e-mail: exact by the COA's sample id, else strain and the day the sample went out (within 3 days)
  {
    const orders = [
      { msg_id: 'a1', order_id: '2611EXL9740', kind: 'placed', sent_at: '2026-11-12T19:46:36Z', samples: [{ id: '2611EXL9740.38868', name: 'TIDEBANGER' }, { id: '2611EXL9740.38869', name: 'ANTIDOTE' }] },
      { msg_id: 'a2', order_id: '2611EXL9561', kind: 'placed', sent_at: '2026-11-09T15:48:00Z', samples: [{ id: '2611EXL9561.37774', name: 'POTION' }] },
      { msg_id: 'a3', order_id: '2611EXL9561', kind: 'edited', sent_at: '2026-11-09T18:49:00Z', samples: [] },
      { msg_id: 'a4', order_id: '2610EXL8908', kind: 'placed', sent_at: '2026-10-21T01:30:00Z', samples: [{ id: '2610EXL8908.35347', name: 'BLACK MAGIC' }, { id: '2610EXL8908.35348', name: 'BLACK MAGIC' }] },
    ];
    const f = (lab, row) => { const m = BAT.orderFor(lab, row, orders); return m && [m.mail.msg_id, m.ids.join(','), m.exact]; };
    assert.deepEqual(f({ sample_id: '2611EXL9561.37774' }, null), ['a2', '2611EXL9561.37774', true], 'the COA sample id finds the e-mail');
    assert.deepEqual(f({ sent_date: '2026-11-12' }, { strain: 'Antidote' }), ['a1', '2611EXL9740.38869', false], 'before the COA: strain and day sent');
    assert.deepEqual(f({ sent_date: '2026-11-12' }, { strain: 'JUNGLE JUICE' }), ['a1', '2611EXL9740.38869', false], 'Jungle Juice is Antidote');
    assert.deepEqual(f(null, { strain: 'TIDEBANGER', test_date: '2026-11-14' }), ['a1', '2611EXL9740.38868', false], "the sheet's TEST DATE, within 3 days");
    assert.equal(f({ sent_date: '2026-11-20' }, { strain: 'ANTIDOTE' }), null, 'more than 3 days off: no e-mail');
    assert.equal(f({ sent_date: '2026-11-12' }, { strain: 'VOODOO' }), null, 'a strain the e-mail does not name');
    assert.deepEqual(f({ sent_date: '2026-10-20' }, { strain: 'BLACK MAGIC' }), ['a4', '2610EXL8908.35347,2610EXL8908.35348', false], 'sent the evening before in UTC; both samples of the strain');
    assert.equal(BAT.orderFor({ sample_id: 'X.1' }, null, []), null);
  }
  const A = ACT.build(weeks, tasks, bat, '2026-10-16', BAT.statusKey);
  const R = A.byId.get('prerolls-2026-10-07'), line = key => R.act.lines.find(l => l.strain + '|' + l.size === key);
  assert.deepEqual([line('TIDE|5pk').counted, line('TIDE|1g').counted, line('VOODOO|5pk').counted, line('VOODOO|1g').counted], [700, null, 500, null],
    'counted = units on the batch sheet past packaging');
  assert.deepEqual(R.act.extra.map(x => x.strain), ['BLACK LIGHT'], 'a counted batch the plan never listed is shown apart');
  const five = R.prods.find(x => x.prod === '5pk'), one = R.prods.find(x => x.prod === '1g');
  assert.deepEqual([five.plan, five.made, five.counted, five.label2], [1800, 520, 1200, 1200],
    'made counts to 5 days after the run (Oct 17 in, Oct 21 out); after-COA labels count up to 3 weeks on');
  assert.deepEqual([one.plan, one.made, one.counted], [1050, 750, null], 'and from 3 days before it (Oct 4)');
  assert.equal(R.act.otherPh, 4, 'general hours on a pre-roll day go to the pre-roll run; Oct 21 is outside every window');
  assert.deepEqual(R.act.missing, ['2026-10-10', '2026-10-12', '2026-10-13', '2026-10-15'], 'planned past days with nothing logged');
  assert.equal(R.act.closed, false);
  const J = A.byId.get('jars-2026-10-19');
  assert.deepEqual(J.prods.map(x => `${x.prod} ${x.plan} ${x.counted}`), ['jar 10 1139', 'bud 10 150'], 'jars plan in lb, samples in cases; counts in jars and bags');
  assert.equal(ACT.runForWeek(A, 'prerolls', '2026-10-12').id, 'prerolls-2026-10-07');
  // labels go to the run that made the product, even when the next run has started; a blank sample count stays blank
  const B2 = ACT.build(weeks, [
    { work_date: '2026-10-19', task: '3.5g jar packed (rec)', people: 5, hours: 4, packaged: 1000, labeled: 0 },
    { work_date: '2026-10-26', task: '3.5g jar labeled (rec)', people: 8, hours: 5, packaged: 0, labeled: 900 },
  ], [{ strain: 'NEBULA', item: 'FLOWER', package_date: '2026-10-27', total_units: 700, budtender_units: null, status: 'DONE' }], '2026-11-02', BAT.statusKey);
  const j1 = B2.byId.get('jars-2026-10-19').prods.find(x => x.prod === 'jar'), j2 = B2.byId.get('jars-2026-10-26');
  assert.deepEqual([j1.made, j1.label, j1.labelPh], [1000, 900, 40], 'Oct 26 labels belong to the Oct 19 run that packed the jars');
  assert.equal(j2.prods.find(x => x.prod === 'jar').label, 0);
  assert.equal(j2.act.lines[0].buds, null, 'a blank budtender count is not a zero');
  assert.equal(ACT.runOn(A, 'prerolls', '2026-10-11').id, 'prerolls-2026-10-07', 'a weekend inside a run belongs to it');
}

// trim estimates: past trims from the trim sheets -> pounds per light; a trim to come = room lights x the site's last 3
{
  const LB = TRIMY.LB;
  const line = (file, tab, start, end, room, lights, strain, bigs, littles, trim, l, block = 0) =>
    ({ file, tab, block, line: l, site: file.startsWith('SLANE') ? '23RD' : '25TH', room, start_date: start, end_date: end, lights, strain, bigs_g: bigs, littles_g: littles, trim_g: trim });
  const lbs = n => n * LB;   // grams for n pounds
  const rows = [
    line('SLANE 2026.xlsx', 'Aug 4-5', '2026-08-04', '2026-08-05', '1', 48, 'Tide', lbs(100), lbs(20), lbs(40), 0),       // 2.50 / light
    line('SLANE 2026.xlsx', 'Aug 19-21', '2026-08-19', '2026-08-21', '3', 45, 'Zang Banger', lbs(110), lbs(25), lbs(45), 0), // 3.00
    line('SLANE 2026.xlsx', 'Sep 11-13', '2026-09-11', '2026-09-13', '2', 54, 'Wizzy', lbs(120), lbs(15), lbs(54), 0),     // 2.50
    line('SLANE 2026.xlsx', 'Oct 2-4', '2026-10-02', '2026-10-04', '1', 48, 'Antidote', lbs(80), lbs(16), lbs(30), 0),     // 2.00
    // a one-strain early harvest, then the room's full trim that repeats it: the early tab is dropped
    line('FILIFERA 2026.xlsx', 'Oct. 6(RM2 early harvest)', '2026-10-06', '2026-10-06', '2', 21, 'Rip Tide', 5000, 900, 0, 0),
    line('FILIFERA 2026.xlsx', 'Oct. 15', '2026-10-15', '2026-10-15', '2', 21, 'Bluebanger', lbs(40), lbs(8), lbs(15), 0),
    line('FILIFERA 2026.xlsx', 'Oct. 15', '2026-10-15', '2026-10-15', '2', 21, 'Rip Tide', 5000, 900, 0, 1),
    // a partial first tab whose strain shows as zero on the later one: folded in
    line('FILIFERA 2026.xlsx', 'April 16-(1 strain)', '2026-04-16', '2026-04-16', '1', 37, 'Zoza x Tide #17', lbs(9), lbs(0.4), 0, 0),
    line('FILIFERA 2026.xlsx', 'April 16 Cont.-(April 30-May 1)', '2026-04-30', '2026-05-01', '1', 37, 'Zoza x Tide #17', 0, 0, 0, 0),
    line('FILIFERA 2026.xlsx', 'April 16 Cont.-(April 30-May 1)', '2026-04-30', '2026-05-01', '1', 37, 'Tidebanger', lbs(90), lbs(10), lbs(30), 1),
  ];
  const ev = TRIMY.events(rows);
  assert.deepEqual(ev.map(e => e.tab), ['April 16 Cont.-(April 30-May 1)', 'Aug 4-5', 'Aug 19-21', 'Sep 11-13', 'Oct 2-4', 'Oct. 15'],
    'the repeated early-harvest tab is dropped and the partial April tab is folded into the next one');
  const apr = ev[0];
  assert.equal(Math.round(apr.lb * 10) / 10, 109.4, 'the folded strain counts once, in the room\'s full trim');
  const r = TRIMY.rate(ev, '23RD', '2026-10-17');
  assert.deepEqual([r.from.map(e => e.tab), Math.round(r.perLight * 1000) / 1000, r.scope], [['Aug 19-21', 'Sep 11-13', 'Oct 2-4'], 2.5, 'site'],
    'the site\'s last 3 trims before the date: (3.00 + 2.50 + 2.00) / 3');
  assert.equal(TRIMY.roomLights(ev, '23RD', '1'), 48);
  const item = { site: '23RD', room: '3', strains: [{ strain: 'ANTIDOTE', n: 8 }, { strain: 'BLUEBANGER', n: null }, { strain: 'RIPTIDE', n: 8 }] };
  const e = TRIMY.estimate(ev, item, '2026-10-17', 0.1);
  assert.deepEqual([e.lights, e.lightsFrom, e.sheetLights, Math.round(e.lb * 10) / 10, Math.round(e.lo), Math.round(e.hi)], [45, 'room', 16, 112.5, 101, 124],
    'the room\'s lights as the trim sheets count them (45) times 2.5 lb, with the usual miss either side');
  assert.deepEqual(e.strains.map(x => `${x.strain} ${x.lb}`), ['ANTIDOTE 20', 'RIPTIDE 20']);
  assert.equal(TRIMY.match(ev, '25TH', '2', '2026-10-16').tab, 'Oct. 15', 'a sheet day within 3 days of the tab finds it');
  assert.equal(TRIMY.match(ev, '25TH', '2', '2026-10-20'), null);
  assert.equal(TRIMY.estimate(ev, { site: 'OLYMPIC', room: '3', strains: [] }, '2026-12-10'), null, 'no lights anywhere: no estimate');
  const all = TRIMY.rate(ev, 'OLYMPIC', '2026-12-10');
  assert.equal(all.scope, 'all', 'a site with no trims yet borrows the last trims of every site');
  const bt = TRIMY.backtest(ev);
  assert.ok(bt && bt.n === 4, 'the backtest scores every trim that had earlier trims at its site (3 at Slane, 1 at Filifera)');
  // the folded early harvests stay findable on their own days, and a past trim's estimate uses its own lights
  const mp = TRIMY.matchPart(ev, '25TH', '2', '2026-10-06');
  assert.deepEqual([mp.of.tab, mp.part.tab, Math.round(mp.part.lb * 10) / 10], ['Oct. 15', 'Oct. 6(RM2 early harvest)', 13]);
  assert.equal(TRIMY.match(ev, '25TH', '2', '2026-10-06'), null);
  assert.equal(TRIMY.estimate(ev, item, '2026-10-02', 0.1, 40).lights, 40, 'a lights override wins over the room\'s latest count');
  // an early harvest with no later tab yet never sets the site's rate
  const early = TRIMY.events([...rows.slice(0, 4), line('SLANE 2026.xlsx', 'Oct 10 (RM2 early)', '2026-10-10', '2026-10-10', '2', 54, 'Wizzy', lbs(20), 0, 0, 0)]);
  assert.equal(Math.round(TRIMY.rate(early, '23RD', '2026-10-17').perLight * 1000) / 1000, 2.5, 'the 0.37 lb/light early harvest is left out');
}

// the endless board: any run of days drawn side by side; a job that runs Sunday into Monday is one bar across the line
{
  const blankW = () => Array(14).fill('');
  const hdr = (labels) => { const h = blankW(); labels.forEach((t, k) => { h[k * 2] = t; }); return h; };
  const g = [blankW(),
    hdr(['OCTOBER, MONDAY 5TH', 'OCTOBER, TUESDAY 6TH', 'OCTOBER, WEDNESDAY 7TH', 'OCTOBER, THURSDAY 8TH', 'OCTOBER, FRIDAY 9TH', 'OCTOBER, SATURDAY 10TH', 'OCTOBER,SUNDAY 11TH']),
    blankW(), blankW(), blankW(),
    hdr(['OCTOBER, MONDAY 12TH', 'OCTOBER, TUESDAY 13TH', 'OCTOBER, WEDNESDAY 14TH', 'OCTOBER, THURSDAY 15TH', 'OCTOBER, FRIDAY 16TH', 'OCTOBER, SATURDAY 17TH', 'OCTOBER,SUNDAY 18TH']),
    blankW(), blankW(), blankW(), blankW()];
  // a trim Sat 10 - Mon 12, and a testing note on Fri 9 with room to spill to the right
  g[2][10] = 'TRIM - JUSTIN'; g[2][11] = 'ROOM 2 @ 25TH'; g[2][12] = 'TRIM - JUSTIN'; g[2][13] = 'ROOM 2 @ 25TH';
  g[6][0] = 'TRIM - JUSTIN'; g[6][1] = 'ROOM 2 @ 25TH';
  g[3][8] = 'TESTING SCHEDULED FOR NOV DROP 1 - BLUEBANGER, TIDEBANGER, BLACK MAGIC, SMOOTHIE, WIZZY';
  const wk = PIPE.parse(g.map(r => r.map(c => /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(',')).join('\n'));
  const M = WEEK.buildModel(wk);
  const R = WEEK.buildRange(M, '2026-10-05', 14, { today: '', drops: new Map() });
  assert.deepEqual([R.n, R.days[0].date, R.days[13].date, R.ix('2026-10-12'), R.days[7].dow], [14, '2026-10-05', '2026-10-18', 7, 0]);
  const trim = R.bars.filter(b => b.lane === 'trim');
  assert.deepEqual(trim.map(b => [b.a, b.b, b.contL, b.contR]), [[5, 7, false, false]], 'Sat 10 to Mon 12 is one bar across the week line');
  const w1 = WEEK.buildBoard(M, '2026-10-05', { today: '', drops: new Map() }), w2 = WEEK.buildBoard(M, '2026-10-12', { today: '', drops: new Map() });
  assert.deepEqual(w1.bars.filter(b => b.lane === 'trim').map(b => [b.a, b.b, b.contR]), [[5, 6, true]], 'the week board still clips it at Sunday');
  assert.deepEqual(w2.bars.filter(b => b.lane === 'trim').map(b => [b.a, b.b, b.contL]), [[0, 0, true]]);
  const test = R.bars.find(b => b.lane === 'testing');
  assert.equal(test.spillEnd, 6, 'a note spills right only to its own Sunday, never into the next week');
}

// the Admin page (beta): what an admin types, the words it shows, the warning before real writes, the change log
{
  // an editor's address: lower case, Wizard Trees only, a bare name gets the domain
  assert.deepEqual(ADMIN.email('  Maria.Lopez' + '@WizardTrees.com '), { email: 'maria.lopez' + '@wizardtrees.com' });
  assert.deepEqual(ADMIN.email('maria'), { email: 'maria' + '@wizardtrees.com' }, 'a bare name gets the Wizard Trees domain');
  for (const bad of ['', '   ', 'maria' + '@gmail.com', 'maria' + '@wizardtrees.com.evil.io', 'ma ria', '@wizardtrees.com', 'maria' + '@sub.wizardtrees.com'])
    assert.ok(ADMIN.email(bad).error, `"${bad}" is refused`);
  // a test copy's id from its address or the bare id; anything else is ''
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-abcd';
  assert.equal(ADMIN.sheetId(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`), id);
  assert.equal(ADMIN.sheetId(`https://docs.google.com/spreadsheets/d/${id}`), id);
  assert.equal(ADMIN.sheetId(`https://docs.google.com/spreadsheets/u/1/d/${id}/edit?usp=sharing`), '', 'only the plain /spreadsheets/d/ address');
  assert.equal(ADMIN.sheetId(`  ${id} `), id, 'a bare id is taken as it is');
  for (const bad of ['', 'not a sheet', `https://drive.google.com/file/d/${id}/view`, 'https://docs.google.com/spreadsheets/d/e/2PACX/pubhtml', 'short_id'])
    assert.equal(ADMIN.sheetId(bad), '', `"${bad}" is not a sheet id`);
  // only what is changing goes to pipeline_admin_settings_set; '' clears the test copy
  assert.deepEqual(ADMIN.args({ enabled: true }), { p_enabled: true });
  assert.deepEqual(ADMIN.args({ test_workbook: '', tabs_on: [] }), { p_tabs_on: [], p_test_workbook: '' });
  assert.deepEqual(ADMIN.args({ test_mode: false, target: 'live', kinds_on: ['rewrite', 'add'], extra: 1 }), { p_test_mode: false, p_target: 'live', p_kinds_on: ['rewrite', 'add'] });
  // ticking a tab or a kind keeps the fixed order, with no repeats
  assert.deepEqual(ADMIN.toggled(ADMIN.TABS, ['ACCESSORY SUPPLY'], 'DISTRO PIPELINE', true), ['DISTRO PIPELINE', 'ACCESSORY SUPPLY']);
  assert.deepEqual(ADMIN.toggled(ADMIN.TABS, ADMIN.TABS, 'DISTRO SUPPLY', false), ['DISTRO PIPELINE', 'ACCESSORY SUPPLY', 'BATCH LABEL SHEET']);
  assert.deepEqual(ADMIN.toggled(ADMIN.TABS, ['DISTRO PIPELINE'], 'BATCH LABEL SHEET', true), ['DISTRO PIPELINE', 'BATCH LABEL SHEET'], 'the batch tab is the fourth switch');
  // each editor's row says which tabs their right covers, as the save program reads it (rules.js TABS[tab].scope: the
  // plan right also covers BATCH LABEL SHEET); 'all' covers every tab
  const W = await import(new URL('../supabase/functions/pipeline-sheet-write/rules.js', import.meta.url).href);
  assert.deepEqual([...ADMIN.TABS].sort(), Object.keys(W.TABS).sort(), 'the Admin page switches every tab the save program knows');
  for (const t of ADMIN.TABS) assert.ok(ADMIN.scopeHelp(W.TABS[t].scope).includes(t), `${t}: named by the ${W.TABS[t].scope} right's help`);
  for (const t of ADMIN.TABS) for (const s of ['plan', 'supply']) if (W.TABS[t].scope !== s) assert.ok(!ADMIN.scopeHelp(s).includes(t), `${t} is not under ${s}`);
  assert.equal(ADMIN.scopeHelp('all'), `all ${['', 'one', 'two', 'three', 'four', 'five', 'six'][ADMIN.TABS.length]} tabs`);
  assert.deepEqual(ADMIN.toggled(ADMIN.KINDS, ['add'], 'rewrite', true), ['rewrite', 'add']);
  assert.deepEqual(ADMIN.toggled(ADMIN.KINDS, null, 'add', true), ['add']);
  // real writes to the live sheet start only with saving on, test mode off and the real sheet picked: that change asks first
  const off = { enabled: false, test_mode: true, target: 'test', tabs_on: ADMIN.TABS, kinds_on: ['rewrite'], has_test_copy: true };
  const almost = { ...off, enabled: true, test_mode: false, target: 'test' };
  assert.equal(ADMIN.goesLive(almost, { target: 'live' }), true, 'pointing an unlocked save at the real sheet asks first');
  assert.equal(ADMIN.goesLive({ ...off, target: 'live', test_mode: false }, { enabled: true }), true, 'switching saving on when it would write the real sheet asks first');
  assert.equal(ADMIN.goesLive({ ...off, enabled: true, target: 'live' }, { test_mode: false }), true, 'turning test mode off on the real sheet asks first');
  assert.equal(ADMIN.goesLive(off, { enabled: true }), false, 'test mode on: no warning');
  assert.equal(ADMIN.goesLive(almost, { tabs_on: ['DISTRO PIPELINE'] }), false, 'the test copy: no warning');
  assert.equal(ADMIN.goesLive({ ...almost, target: 'live' }, { tabs_on: ['DISTRO PIPELINE'] }), false, 'already live, fewer tabs: no second warning');
  // every way real writes become possible asks, not only the three main switches
  const liveNoTabs = { ...almost, target: 'live', tabs_on: [] };
  assert.equal(ADMIN.isLive(liveNoTabs), false, 'no tabs on: nothing can be written');
  assert.equal(ADMIN.goesLive(liveNoTabs, { tabs_on: ['DISTRO PIPELINE'] }), true, 'ticking the first tab with everything else live asks');
  assert.equal(ADMIN.goesLive({ ...almost, target: 'live', kinds_on: [] }, { kinds_on: ['add'] }), true, 'ticking the first kind with everything else live asks');
  const liveRewrite = { ...almost, target: 'live', kinds_on: ['rewrite'] };
  assert.equal(ADMIN.goesLive(liveRewrite, { kinds_on: ['rewrite', 'add'] }), true, 'adding new lines while live asks');
  assert.equal(ADMIN.goesLive({ ...liveRewrite, tabs_on: ['DISTRO PIPELINE'] }, { tabs_on: ['DISTRO PIPELINE', 'DISTRO SUPPLY'] }), true, 'another tab while live asks');
  assert.equal(ADMIN.goesLive(liveRewrite, { kinds_on: [] }), false, 'switching a kind off asks nothing');
  assert.equal(ADMIN.goesLive(liveRewrite, { test_mode: true }), false, 'test mode back on asks nothing');
  assert.equal(ADMIN.goesLive(liveRewrite, { test_workbook: '' }), false, 'clearing the test copy while live asks nothing');
  assert.equal(ADMIN.liveAsk(almost, { target: 'live' }),
    'Saves from the app will change the real sheet the whole crew works from, right away: changing lines on the DISTRO PIPELINE, DISTRO SUPPLY, ACCESSORY SUPPLY and BATCH LABEL SHEET tabs.\n\nTurn this on?');
  assert.equal(ADMIN.liveAsk({ ...liveRewrite, tabs_on: ['DISTRO PIPELINE'] }, { kinds_on: ['rewrite', 'add'] }),
    'Saves from the app already change the real sheet the whole crew works from. After this they can also add new lines on the DISTRO PIPELINE tab, right away.\n\nGo ahead?');
  assert.equal(ADMIN.liveAsk({ ...liveRewrite, tabs_on: ['DISTRO PIPELINE'] }, { tabs_on: ['DISTRO PIPELINE', 'DISTRO SUPPLY'] }),
    'Saves from the app already change the real sheet the whole crew works from. After this they can also change lines on the DISTRO SUPPLY tab, right away.\n\nGo ahead?');
  assert.equal(ADMIN.liveAsk(liveRewrite, { kinds_on: [] }), '');
  // the same rule as the server's, case by case (pipeline_admin_settings_set: v_now and (not v_was or a new tab or kind))
  const server = (b, p) => { const a = { ...b, ...p }, L = x => x.enabled && !x.test_mode && x.target === 'live' && x.tabs_on.length > 0 && x.kinds_on.length > 0;
    return L(a) && (!L(b) || a.tabs_on.some(t => !b.tabs_on.includes(t)) || a.kinds_on.some(k => !b.kinds_on.includes(k))); };
  const states = [];
  for (const enabled of [false, true]) for (const test_mode of [false, true]) for (const target of ['test', 'live'])
    for (const tabs_on of [[], ['DISTRO PIPELINE'], ADMIN.TABS]) for (const kinds_on of [[], ['rewrite'], ['rewrite', 'add']])
      states.push({ enabled, test_mode, target, tabs_on, kinds_on, has_test_copy: true });
  const patches = [{ enabled: true }, { enabled: false }, { test_mode: false }, { test_mode: true }, { target: 'live' }, { target: 'test' },
    { tabs_on: [] }, { tabs_on: ['DISTRO PIPELINE'] }, { tabs_on: ADMIN.TABS }, { kinds_on: [] }, { kinds_on: ['rewrite'] }, { kinds_on: ['add'] }, { kinds_on: ['rewrite', 'add'] }];
  for (const st of states) for (const p of patches)
    assert.equal(ADMIN.goesLive(st, p), server(st, p), `page and server agree on ${JSON.stringify(st)} + ${JSON.stringify(p)}`);
  // what Save does right now, in one sentence
  assert.match(ADMIN.summary(off), /^Saving to the sheet from the app is off\./);
  assert.match(ADMIN.summary({ ...off, enabled: true }), /^Test mode: Save checks each change against the test copy and writes nothing\. Only changing lines\.$/);
  assert.match(ADMIN.summary({ ...off, enabled: true, has_test_copy: false }), /no test copy is set/);
  assert.match(ADMIN.summary({ ...off, enabled: true, has_test_copy: false, target: 'live' }), /^Test mode: Save checks each change against the real sheet/, 'the real sheet needs no test copy');
  assert.match(ADMIN.summary({ ...off, enabled: true, tabs_on: [] }), /no tabs are switched on/);
  assert.match(ADMIN.summary({ ...off, enabled: true, kinds_on: [] }), /no kinds of change/);
  assert.equal(ADMIN.summary({ ...almost, target: 'live', tabs_on: ['DISTRO PIPELINE'], kinds_on: ['rewrite', 'add'] }),
    'Saving is on: Save writes each change to the real sheet the crew works from. Only the DISTRO PIPELINE tab.');
  assert.equal(ADMIN.summary({ ...almost, tabs_on: ['DISTRO SUPPLY', 'ACCESSORY SUPPLY'], kinds_on: ['add'] }),
    'Saving is on: Save writes each change to the test copy. Only the DISTRO SUPPLY and ACCESSORY SUPPLY tabs. Only adding new lines.');
  assert.equal(ADMIN.isLive({ ...almost, target: 'live' }), true);
  assert.equal(ADMIN.isLive({ ...almost, target: 'live', enabled: false }), false);
  // the last admin on the list stays: never removed, never made not-admin (yourself included)
  const eds = [{ email: 'a', admin: true }, { email: 'b', admin: false }];
  assert.ok(ADMIN.removeBlock(eds, 'a') && ADMIN.changeBlock(eds, 'a', false), 'the only admin cannot be removed or lose admin');
  assert.equal(ADMIN.changeBlock(eds, 'a', true), '', 'the only admin can still change what they edit');
  assert.equal(ADMIN.removeBlock(eds, 'b'), '');
  assert.equal(ADMIN.removeBlock([...eds, { email: 'c', admin: true }], 'a'), '', 'with another admin, an admin can go');
  assert.equal(ADMIN.removeBlock([{ email: 'b', admin: false }], 'b'), '', 'no admins on the list (universal admins only): editors can go');
  // the change log, as sentences (never a sheet id)
  const at = '2026-11-11T15:29:40Z', who = 'pat.lee' + '@wizardtrees.com', m = 'maria' + '@wizardtrees.com';
  assert.equal(ADMIN.nameOf(who), 'Pat');
  assert.equal(ADMIN.describe({ at, email: who, action: 'editor_add', subject: m, after: { scope: 'plan', admin: true, viewer_added: true } }),
    `Added ${m} as an editor of the plan, and an admin`);
  assert.equal(ADMIN.describe({ at, email: who, action: 'editor_change', subject: m, before: { scope: 'plan', admin: true }, after: { scope: 'all', admin: false } }),
    `Changed ${m}: can now change the plan and supplies, no longer an admin`);
  assert.equal(ADMIN.describe({ at, email: who, action: 'editor_remove', subject: m, before: { scope: 'supply', admin: false } }), `Took ${m} off the editors list`);
  const before = { enabled: false, test_mode: true, target: 'test', tabs_on: ['DISTRO PIPELINE', 'DISTRO SUPPLY', 'ACCESSORY SUPPLY'], kinds_on: ['rewrite'], test_copy: true };
  assert.equal(ADMIN.describe({ at, email: who, action: 'settings', before,
    after: { ...before, enabled: true, test_mode: false, target: 'live', tabs_on: ['DISTRO PIPELINE'], kinds_on: ['rewrite', 'add'] } }),
    'Turned saving to the sheet on; turned test mode off; pointed saves at the real sheet; switched off the DISTRO SUPPLY and ACCESSORY SUPPLY tabs; switched on adding new lines');
  assert.equal(ADMIN.describe({ at, email: who, action: 'settings', before, after: { ...before, test_copy: true, test_copy_changed: true } }), 'Changed the test copy');
  assert.equal(ADMIN.describe({ at, email: who, action: 'settings', before, after: { ...before, test_copy: false } }), 'Cleared the test copy');
  assert.equal(ADMIN.describe({ at, email: who, action: 'settings', before: { ...before, test_copy: false }, after: before }), 'Set the test copy');
  assert.equal(ADMIN.describe({ at, email: who, action: 'settings', before, after: { ...before, kinds_on: [] } }), 'Switched off changing lines');
  // Add says what the server did, not what was asked
  assert.equal(ADMIN.alreadyListed({ email: m, scope: 'all', admin: true }), `${m} is already on the list, and can change the plan and supplies, and is an admin. Nothing was changed.`);
  assert.equal(ADMIN.addedSay({ email: m, scope: 'plan', admin: false, added: true }, m),
    `Added ${m}. They can change the plan whenever saving is on.`);
  assert.equal(ADMIN.addedSay({ email: m, scope: 'all', admin: true, added: false }, m),
    `${m} was already on the list, so nothing new was added. They can change the plan and supplies whenever saving is on. They are also an admin.`);
  assert.match(ADMIN.addedSay(null, m), /^Saved\. The list below shows/);
  assert.equal(ADMIN.changedSay({ email: m, scope: 'supply', admin: false, added: false }, m), `Saved: ${m} can change the supplies.`);
  assert.match(ADMIN.changedSay({ email: m, scope: 'supply', admin: false, added: true }, m), /no longer on the list \(someone took them off meanwhile\), so they were added back/);
  console.log('admin page: addresses, test copy ids, the live-sheet warning, the summary sentence, the last-admin rule and the change log read right');
  console.log('admin page: the live-sheet question comes up however real writes are opened, page and server agree, and Add reports what the server did');
}

// the Admin page's cloud sync jobs card (supabase/pipeline-sync.sql): links, words, the comparison report
{
  const [marks, trims, batches] = ADMIN.SYNC;
  assert.deepEqual(ADMIN.SYNC.map(j => j.job), ['marks', 'trims', 'batches'], 'the three jobs pipeline-sync.sql seeds');
  assert.deepEqual(ADMIN.SYNC_MODES.map(x => x[0]), ['off', 'shadow', 'write'], 'the modes pipeline_sync_settings allows');
  // a pasted link becomes the bare Drive id; a file where a folder belongs (or the other way round) is refused
  const fid = '1AbCdEfGhIjKlMnOpQrStUv_wx-YZ0123';
  assert.deepEqual(ADMIN.driveId(`https://drive.google.com/drive/folders/${fid}?usp=sharing`, trims), { id: fid });
  assert.deepEqual(ADMIN.driveId(`https://drive.google.com/drive/u/0/folders/${fid}`, trims), { id: fid });
  assert.deepEqual(ADMIN.driveId(`https://docs.google.com/spreadsheets/d/${fid}/edit#gid=0`, batches), { id: fid });
  assert.deepEqual(ADMIN.driveId(`https://drive.google.com/file/d/${fid}/view?usp=drive_link`, batches), { id: fid });
  assert.deepEqual(ADMIN.driveId(`https://drive.google.com/open?id=${fid}`, batches), { id: fid });
  assert.deepEqual(ADMIN.driveId(`  ${fid} `, trims), { id: fid }, 'a bare id is taken as it is');
  assert.match(ADMIN.driveId(`https://drive.google.com/file/d/${fid}/view`, trims).error, /^That's the address of a file/);
  assert.match(ADMIN.driveId(`https://drive.google.com/drive/folders/${fid}`, batches).error, /^That's the address of a folder/);
  assert.match(ADMIN.driveId(`https://docs.google.com/spreadsheets/d/${fid}/edit`, batches, fid).error, /WIZARD TREES workbook/, 'the board\'s own workbook is refused');
  for (const bad of ['', 'not a link', 'https://example.com/nothing', 'short'])
    assert.ok(ADMIN.driveId(bad, trims).error, `"${bad}" is refused`);
  // a job reads only once its source is set (red cells read the board's own workbook)
  assert.equal(ADMIN.syncNeedsSource(marks, { source_set: false }), false);
  assert.equal(ADMIN.syncNeedsSource(trims, { source_set: false }), true);
  assert.match(ADMIN.syncModeBlock(trims, { source_set: false }, 'shadow'), /^Paste the address of the 2026 TRIM SHEETS folder first/);
  assert.equal(ADMIN.syncModeBlock(trims, { source_set: false }, 'off'), '', 'Off never needs a source');
  assert.equal(ADMIN.syncModeBlock(trims, { source_set: true }, 'write'), '');
  // Write asks first and says how the comparisons went; leaving Write asks too; Off to Compare only does not
  const okRun = { status: 'compared', at: '2026-11-10T10:00:00Z', diff: { ok: true, next: 362, live: 362, added: 0, removed: 0, changed: 0, same: 362, dup: 0, sample: [] } };
  const badRun = { status: 'compared', at: '2026-11-11T10:00:00Z', diff: { ok: false, next: 913, live: 912, added: 1, removed: 0, changed: 1, same: 911, dup: 0,
    sample: [{ key: '3|6', what: 'added' }, { key: '14|3', what: 'changed', fields: { fill: [false, true], txt: ['VOODOO', 'VOODOO 6'] } }] } };
  assert.match(ADMIN.syncModeAsk(trims, { mode: 'shadow', runs: [okRun] }, 'write'), /^Switch Trim pounds to Write\?\n\nThe cloud job will write the trim pounds into the app on its next run\. Its last comparison matched\./);
  assert.match(ADMIN.syncModeAsk(marks, { mode: 'shadow', runs: [badRun, okRun] }, 'write'), /Its last comparison found differences\./);
  assert.match(ADMIN.syncModeAsk(marks, { mode: 'off', runs: [] }, 'write'), /It hasn't compared yet\./);
  assert.match(ADMIN.syncModeAsk(marks, { mode: 'write', runs: [] }, 'off'), /stops writing the red cells into the app\. If the job on Gianni's computer has been switched off, ask him to turn it back on/);
  assert.equal(ADMIN.syncModeAsk(marks, { mode: 'off', runs: [] }, 'shadow'), '');
  assert.match(ADMIN.syncModeSaid(batches, 'shadow', 'write'), /^Write\. On its next run the cloud job writes the batches into the app/);
  assert.match(ADMIN.syncModeSaid(batches, 'write', 'off'), /^Off\. The cloud job does nothing now\. If the job on Gianni's computer/);
  // where a difference is, and what it is, in the sheet's own terms
  assert.equal(ADMIN.syncWhere('marks', '14|3'), 'Cell D15');
  assert.equal(ADMIN.syncWhere('marks', '0|27'), 'Cell AB1');
  assert.equal(ADMIN.syncWhere('trims', 'SLANE 2026.xlsx|Oct 2-4|0|2'), 'SLANE 2026.xlsx, tab Oct 2-4, room 1, strain 3');
  assert.equal(ADMIN.syncWhere('batches', '41'), 'Row 41');
  assert.equal(ADMIN.syncDiffSay(trims, okRun.diff), 'all 362 trim lines match the app');
  assert.equal(ADMIN.syncDiffSay(marks, badRun.diff), "2 differences in 913 marked cells (1 the app doesn't have, 1 that differ)");
  assert.deepEqual(ADMIN.syncDiffItems('marks', badRun.diff), ["Cell G4: the cloud job found it, the app doesn't have it",
    'Cell D15: red fill is no in the app, yes as the cloud job read it; the text is VOODOO in the app, VOODOO 6 as the cloud job read it']);
  assert.deepEqual(ADMIN.syncDiffItems('batches', { sample: [{ key: '7', what: 'removed' }, { key: '9', what: 'changed', fields: { coa_date: [null, '2026-11-02'] } }] }),
    ["Row 7: the app has it, the cloud job didn't find it", 'Row 9: coa date is blank in the app, 2026-11-02 as the cloud job read it']);
  assert.equal(ADMIN.syncRunSay(trims, { status: 'saved', n_rows: 362 }), 'Saved 362 trim lines to the app');
  assert.equal(ADMIN.syncRunSay(marks, { status: 'error', error: 'Google: could not read the sheet (HTTP 403)' }), 'Failed: Google: could not read the sheet (HTTP 403)');
  assert.equal(ADMIN.syncRunSay(marks, { status: 'settings', mode: 'shadow', run_by: 'pat.lee' + '@wizardtrees.com' }), 'Settings changed by Pat: now Compare only');
  for (const st of ['saved', 'unchanged', 'compared', 'waiting', 'partial', 'busy', 'settings', 'error'])
    assert.ok(ADMIN.syncRunSay(marks, { status: st, mode: 'shadow', diff: okRun.diff }) && !/undefined/.test(ADMIN.syncRunSay(marks, { status: st, mode: 'shadow', diff: okRun.diff })), `a ${st} run reads as a sentence`);
  const day = at => at.slice(0, 10);
  assert.equal(ADMIN.syncTrack([], day), 'No comparisons yet.');
  assert.equal(ADMIN.syncTrack([okRun, { status: 'busy' }, okRun], day), '2 comparisons since 2026-11-10: all matched.');
  assert.equal(ADMIN.syncTrack([badRun, okRun], day), '2 comparisons since 2026-11-10: 1 of them found differences; the newest did too.');
  assert.equal(ADMIN.syncTrack([okRun, badRun], day), '2 comparisons since 2026-11-11: 1 of them found differences; the newest matched.');
  assert.equal(ADMIN.syncTrack([badRun], day), '1 comparison since 2026-11-11: none matched.');
  // what Compare now answered
  assert.deepEqual(ADMIN.syncCompareSay(trims, 200, { status: 'compared', diff: okRun.diff }), { bad: false, text: 'Compared just now: all 362 trim lines match the app.' });
  assert.equal(ADMIN.syncCompareSay(trims, 200, { ok: true, skipped: 'busy' }).text, "It's running right now. Try again in a minute.");
  assert.match(ADMIN.syncCompareSay(trims, 404, null).text, /isn't on the server yet/);
  assert.match(ADMIN.syncCompareSay(trims, 401, { ok: false }).text, /didn't accept your sign-in/);
  assert.match(ADMIN.syncCompareSay(trims, 0, null).text, /Couldn't reach the cloud job/);
  assert.match(ADMIN.syncCompareSay(batches, 200, { status: 'error', error: 'Batch Label Sheet.xlsx is in the trash' }).text, /^It failed: Batch Label Sheet\.xlsx is in the trash$/);
  for (const st of ['waiting', 'unchanged', 'partial']) assert.ok(ADMIN.syncCompareSay(marks, 200, { status: st }).text, `Compare now: ${st}`);
  console.log('admin page, cloud sync jobs: links become Drive ids, Write asks first, and runs and differences read in plain words');
  // the page's words, with no em dashes anywhere on the Admin page
  const adminPage = html.split('/* ---------------- Admin page (beta, pipeline admins only) ----------------')[1].split('/* ---------------- Delivery/Visit schedule')[0];
  assert.ok(!/\u2014/.test(adminSrc + adminPage), 'no em dashes on the Admin page');
}

// optional: a real export of the tab, to see it parses end to end
if (realSup) {
  const real = SUP.parse(readFileSync(realSup, 'utf8'), 'DISTRO SUPPLY');
  assert.ok(real && real.items.length > 100, 'real supply export parses');
  console.log(`real supply export: ${real.items.length} items, ${real.items.filter(i => i.below).length} below par, sites ${real.sites.join(' ')}`);
}
if (realBat) {
  const rows = JSON.parse(readFileSync(realBat, 'utf8'));
  const groups = BAT.groups(rows);
  assert.equal(groups.reduce((a, x) => a + x.rows.length, 0), rows.length, 'every batch lands in a group');
  assert.ok(groups[groups.length - 1].finished, 'finished batches come last');
  const coded = rows.filter(r => BAT.decode(r.batch_code).site).length;
  console.log(`real batches: ${rows.length} rows, ${coded} with a site in the code; ${groups.map(x => `${x.label} ${x.rows.length}`).join(', ')}`);
}
if (realPipe) {
  const real = PIPE.parse(readFileSync(realPipe, 'utf8'));
  const n = real.reduce((a, x) => a + x.days.reduce((b, d) => b + d.items.length, 0), 0);
  assert.ok(real.length > 10 && n > 100, 'real export parses');
  // every week builds a board, and no bar is left without a headline
  const M = WEEK.buildModel(real);
  let bars = 0;
  for (const w of real) {
    const B = WEEK.buildBoard(M, w.start, { today: '', summary: WEEK.summarize(w), drops: new Map() });
    for (const l of B.lanes) for (const b of [...l.headTracks.flat(), ...l.rows.flatMap(r => r.tracks.flat())]) {
      bars++;
      if (!(l.id === 'jars' || l.id === 'prerolls') || b.kind === 'head') assert.ok(b.head, `bar with no headline in ${w.start} ${l.id}`);
    }
    for (const d of w.days) WEEK.dayBoard(M, d.date, { drops: new Map() });
  }
  console.log(`real export: ${real.length} weeks, ${n} items, ${bars} bars, ${real[0].start} to ${real[real.length - 1].start}`);
  if (realTrims) {
    const ev = TRIMY.events(JSON.parse(readFileSync(realTrims, 'utf8')));
    const bt = TRIMY.backtest(ev);
    assert.ok(ev.length >= 40 && bt && bt.miss < 0.2, 'real trims parse and the estimate stays within 20% on average');
    console.log(`real trims: ${ev.length} trims; estimates off by ${Math.round(bt.miss * 1000) / 10}% on average, within 10% on ${bt.within10} of ${bt.n}`);
  }
  if (realTasks && realBat) {
    // plan vs actual on the real sheets: September's run is closed, so its figures hold still
    const A = ACT.build(real, JSON.parse(readFileSync(realTasks, 'utf8')), JSON.parse(readFileSync(realBat, 'utf8')), '2026-10-15', BAT.statusKey);
    const sep = A.byId.get('prerolls-2026-09-07');
    assert.ok(sep, 'the Sep 7-15 pre-roll run is found');
    const f = sep.prods.find(x => x.prod === '5pk'), g = sep.prods.find(x => x.prod === '1g');
    assert.deepEqual([f.plan, g.plan, f.sticks, f.label2, g.label2], [4450, 3000, 10350, 2773, 1820]);
    console.log(`real plan vs actual: ${A.runs.prerolls.length} pre-roll runs, ${A.runs.jars.length} jar runs; Sep 7-15 5-packs plan ${f.plan}, made ${f.made}, counted ${f.counted}`);
  }
}
// the live sheet's wording that the reader used to miss (cells E669, I668 and A642 on 2026-11-10)
{
  const [j] = PIPE.structure([{ title: 'SORT/PACKAGE TO JARS (ADD VERIFICATION STICKER): \nBLACK MAGIC --- 3.5G & 1.5G BUDTENDER SAMPLE', details: [] }]);
  assert.equal(j.type, 'jars');
  assert.deepEqual(j.lines.map(l => [l.strain, l.lbs, l.notes]), [['BLACK MAGIC', null, ['3.5G & 1.5G BUDTENDER SAMPLE']]], 'a jar job written "STRAIN --- products" names its strain, with no pounds');
  assert.deepEqual(PIPE.listedStrains('TBD - TESTING SCHEDULED FOR DEC DROP 2-  TIDEBANGER, ANTIDOTE, BLUEBANGER, ZANGBANGER, VOODOO'),
    ['TIDEBANGER', 'ANTIDOTE', 'BLUEBANGER', 'ZANGBANGER', 'VOODOO'], '"DROP 2-  TIDEBANGER" keeps its first strain');
  assert.deepEqual(PIPE.listedStrains('TESTING SCHEDULED FOR NOV DROP 1 - BLUEBANGER, TIDEBANGER'), ['BLUEBANGER', 'TIDEBANGER']);
  assert.equal(PIPE.typeOf('JUSTIN DISTRO / LORENZO TRIM'), 'crew', 'a who-is-where line is crew');
  assert.equal(PIPE.typeOf('LOREZNO OFF / JUSTIN DISTRO'), 'crew');
  assert.equal(PIPE.typeOf('TRIM -LORENZO'), 'trim', 'a trim led by a person stays a trim');
  console.log('live wording: current jar lines, "DROP 2-" testing lists and who-is-where crew lines read right');
}

// ---------------- Edit model (release 1a): an edit -> the exact cells to rewrite, proven by reading them back ----------------
{
  const blankE = () => Array(14).fill('');
  const g = [['WIZARD TREES PRODUTION PIPELINE ', ...Array(13).fill('')]];
  const head = labels => { const h = blankE(); labels.forEach((t, k) => { h[k * 2] = t; }); return h; };
  g.push(head(['NOVEMBER, MONDAY 2ND', 'NOVEMBER, TUESDAY 3RD', 'NOVEMBER, WEDNESDAY 4TH', 'NOVEMBER, THURSDAY 5TH', 'NOVEMBER, FRIDAY 6TH',
    'NOVEMBER, SATURDAY 7TH', 'NOVEMBER,SUNDAY 8TH']));
  const put = (r, day, task, detail = '') => { while (g.length <= r) g.push(blankE()); g[r][day * 2] = task; g[r][day * 2 + 1] = detail; };
  const JAR = s => `SORT/PACKAGE TO JARS (ADD VERIFICATION STICKER): \n${s} --- 3.5G & 1.5G BUDTENDER SAMPLE`;
  // Mon: two crew lines, a pre-roll run, two jar lines (one written "TIDE---")
  put(2, 0, 'JUSTIN DISTRO / LORENZO TRIM'); put(3, 0, 'NOURI ON CALL FOR PORTAL WORK');
  put(4, 0, 'PREROLLS- GRIND, PRODUCE, PACKAGE, ADD BATCH LABEL (ADD VERIFICATION STICKER)');
  put(5, 0, 'VOODOO', '5PK .7G -- 600'); put(6, 0, '', '1G PREROLL- 600');
  put(7, 0, 'TIDE', '5PK .7G -- 1,200'); put(8, 0, '', '1G PREROLL- 700');
  put(9, 0, JAR('BLACK MAGIC')); put(10, 0, 'SORT/PACKAGE TO JARS (ADD VERIFICATION STICKER): \nTIDE--- 3.5G & 1.5G BUDTENDER SAMPLE');
  // Tue: both TIDE sizes in one cell with a CRLF; VOODOO 1g at 500, not 600; a Nabis line
  put(2, 1, 'LOREZNO & JUSTIN DISTRO');
  put(3, 1, 'TIDE', '5PK .7G -- 1,200\r\n1G PREROLL- 700');
  put(4, 1, 'VOODOO', '5PK .7G -- 600'); put(5, 1, '', '1G PREROLL- 500');
  put(6, 1, JAR('BLACK MAGIC')); put(7, 1, 'STAGE DEC DROP 3 FOR NABIS');
  // Wed: a pre-roll job with no strain list (does not end the run), an older-style jar job, testing
  put(2, 2, 'PREROLLS- GRIND, PRODUCE, PACKAGE');
  put(3, 2, 'SORT/PACKAGE TO JARS (ADD VERIFICATION STICKER): SMOOTHIE', '10 LBS- 3.5G (4-5 NUG MAX)'); put(4, 2, '', '10 CASES OF 1.5G BAGS (1-2  NUG MAX)');
  put(5, 2, 'TBD - TESTING SCHEDULED FOR DEC DROP 2-  TIDEBANGER, ANTIDOTE');
  // Thu: the strain list again; Fri: no pre-rolls (the run ends); Sat: VOODOO 1g in two jobs
  put(2, 3, 'VOODOO', '5PK .7G -- 600'); put(3, 3, '', '1G PREROLL- 600');
  put(4, 3, 'TIDE', '5PK .7G -- 1,200'); put(5, 3, '', '1G PREROLL- 700'); put(6, 3, 'DEC DROP 1');
  put(2, 4, 'MAKE SURE SUPPLY COUNTS ARE ON POINT FOR 25TH & 23RD!!');
  put(2, 5, 'PREROLLS FOR CARLOS- GRIND'); put(3, 5, 'VOODOO', '1G PREROLL- 100'); put(4, 5, 'FINISH PREROLLS'); put(5, 5, 'VOODOO', '1G PREROLL- 200');
  put(2, 6, 'JUSTIN/NOURI/LORENZO OFF');
  put(11, 0, '');
  // the next week lists VOODOO too: a run never leaves its own week band
  g.push(head(['NOVEMBER, MONDAY 9TH', 'NOVEMBER, TUESDAY 10TH', 'NOVEMBER, WEDNESDAY 11TH', 'NOVEMBER, THURSDAY 12TH', 'NOVEMBER, FRIDAY 13TH',
    'NOVEMBER, SATURDAY 14TH', 'NOVEMBER,SUNDAY 15TH']));
  put(13, 0, 'VOODOO', '5PK .7G -- 600'); put(14, 0, '', '1G PREROLL- 600');
  const W = PIPE.parse(g), HEAD = 'NOVEMBER, MONDAY 2ND';
  const frozen = JSON.stringify(g);
  const cellsOf = r => r.ops.map(o => [o.r, o.c]);
  EDIT.setToday('2026-11-02');   // the made-up week is "this week"; past weeks are hidden in the sheet and never edited
  const okR = (r, why) => { assert.ok(r.ok, `${why}: ${r.message}`); return r; };
  const no = (r, re, why) => { assert.equal(r.ok, false, why); assert.match(r.message, re, why); assert.ok(!/—/.test(r.message), 'no em dash in messages'); };

  // pre-roll amount: every day of the run, only the number changes, each op carries its week header and day
  const v1 = okR(EDIT.prerollAmount(W, g, { date: '2026-11-02', strain: 'VOODOO', size: '1g', n: 450 }), 'VOODOO 1g run');
  assert.deepEqual(cellsOf(v1), [[6, 1], [5, 3], [3, 7]], 'Mon and Tue, past the listless Wednesday to Thu; Fri ends the run');
  assert.deepEqual(v1.ops.map(o => [o.expect, o.text]), [['1G PREROLL- 600', '1G PREROLL- 450'], ['1G PREROLL- 500', '1G PREROLL- 450'], ['1G PREROLL- 600', '1G PREROLL- 450']]);
  assert.ok(v1.ops.every(o => o.tab === 'DISTRO PIPELINE' && o.find.week === HEAD && o.find.day === o.c >> 1 && o.find.owner === 'VOODOO' && o.number === false), 'every op names its week, day and strain');
  assert.deepEqual([v1.intent, v1.summary], ['VOODOO 1g pre-rolls to 450, every day of the run', 'Writes 3 cells: 1G PREROLL- 450 on Mon, Tue, Thu']);
  assert.deepEqual(v1.cells.map(c => c.a1), ['B7', 'D6', 'H4']);
  assert.deepEqual(v1.reads, ['Mon Nov 2: VOODOO 1g 450', 'Tue Nov 3: VOODOO 1g 450', 'Thu Nov 5: VOODOO 1g 450']);
  {
    const after = PIPE.parse(EDIT.apply(g, v1.ops));
    const n1 = (wk, k) => after[wk].days[k].items.filter(i => i.type === 'prerolls').flatMap(i => i.lines).filter(l => l.strain === 'VOODOO' && l.size === '1g').map(l => l.n);
    assert.deepEqual([n1(0, 0), n1(0, 1), n1(0, 3), n1(0, 5), n1(1, 0)], [[450], [450], [450], [100, 200], [600]], 'the next week and the Saturday jobs keep their amounts');
    assert.equal(JSON.stringify(g), frozen, 'apply works on a copy');
  }
  const t5 = okR(EDIT.prerollAmount(W, g, { date: '2026-11-03', strain: 'TIDE', size: '5pk', n: '1500' }), 'TIDE 5-pack run');
  assert.deepEqual(t5.ops.map(o => o.text), ['5PK .7G -- 1,500', '5PK .7G -- 1,500\r\n1G PREROLL- 700', '5PK .7G -- 1,500'],
    'commas kept; in a cell holding both sizes only the 5-pack line changes and the line break stays');
  assert.equal(t5.intent, 'TIDE 5-pack pre-rolls 1200 to 1500, every day of the run');
  const only = okR(EDIT.prerollAmount(W, g, { date: '2026-11-05', strain: 'VOODOO', size: '1g', n: 450, only: true }), 'only Thursday');
  assert.deepEqual([cellsOf(only), only.intent], [[[3, 7]], 'VOODOO 1g pre-rolls 600 to 450, only Thu Nov 5']);
  no(EDIT.prerollAmount(W, g, { date: '2026-11-07', strain: 'VOODOO', size: '1g', n: 450, only: true }), /more than once on Sat/, 'two jobs list VOODOO 1g on Saturday');
  const sat = okR(EDIT.prerollAmount(W, g, { date: '2026-11-07', strain: 'VOODOO', size: '1g', n: 150, only: true, cell: [3, 11] }), 'the clicked Saturday line');
  assert.deepEqual([cellsOf(sat), sat.ops[0].text], [[[3, 11]], '1G PREROLL- 150']);
  no(EDIT.prerollAmount(W, g, { date: '2026-11-05', strain: 'VOODOO', size: '1g', n: 600, only: true }), /Nothing to change/, 'same amount');
  no(EDIT.prerollAmount(W, g, { date: '2026-11-05', strain: 'VOODOO', size: '1g', n: 'lots' }), /whole number/, 'not a number');
  no(EDIT.prerollAmount(W, g, { date: '2026-11-05', strain: 'NEBULA', size: '1g', n: 5 }), /isn't on Thu/, 'a strain the day does not list');
  no(EDIT.prerollAmount(W, g, { date: '2027-03-01', strain: 'VOODOO', size: '1g', n: 5 }), /Couldn't find that day/, 'a day the sheet does not have');
  assert.deepEqual([EDIT.rewriteAmount('1.5G PREROLL- 300', '1.5g', 250).text, EDIT.rewriteAmount('5PK- 128 UNITS', '5pk', 130).text, EDIT.rewriteAmount('JUST A NOTE', '1g', 5)],
    ['1.5G PREROLL- 250', '5PK- 130 UNITS', null], 'the amount is the first number that is not part of a size');

  // jar strain swap: only the name changes, so colored words around it keep their places
  const j1 = okR(EDIT.jarStrain(W, g, { date: '2026-11-03', strain: 'BLACK MAGIC', to: 'tea  party' }), 'BLACK MAGIC to TEA PARTY');
  assert.deepEqual(cellsOf(j1), [[9, 0], [6, 2]], 'Mon and Tue; Wednesday packs another strain');
  assert.ok(j1.ops.every(o => o.text === JAR('TEA PARTY') && o.expect === JAR('BLACK MAGIC')));
  assert.deepEqual([j1.intent, j1.summary], ['Jars BLACK MAGIC to TEA PARTY, every day of the run', 'Writes 2 cells: TEA PARTY in place of BLACK MAGIC on Mon to Tue']);
  const j2 = okR(EDIT.jarStrain(W, g, { date: '2026-11-02', strain: 'TIDE', to: 'NEBULA' }), 'TIDE--- style');
  assert.equal(j2.ops[0].text, 'SORT/PACKAGE TO JARS (ADD VERIFICATION STICKER): \nNEBULA--- 3.5G & 1.5G BUDTENDER SAMPLE', 'her spacing around --- is kept');
  const j3 = okR(EDIT.jarStrain(W, g, { date: '2026-11-04', strain: 'SMOOTHIE', to: 'ZOZA' }), 'older style with pounds');
  assert.equal(j3.ops[0].text, 'SORT/PACKAGE TO JARS (ADD VERIFICATION STICKER): ZOZA');
  {
    const wed = PIPE.parse(EDIT.apply(g, j3.ops))[0].days[2].items.find(i => i.type === 'jars').lines[0];
    assert.deepEqual([wed.strain, wed.lbs, wed.cases], ['ZOZA', 10, 10], 'the pounds and cases lines stay with it');
  }
  no(EDIT.jarStrain(W, g, { date: '2026-11-03', strain: 'BLACK MAGIC', to: 'TEA & PARTY' }), /new strain name/, 'a name the reader would not take');
  no(EDIT.jarStrain(W, g, { date: '2026-11-03', strain: 'BLACK MAGIC', to: 'Black Magic' }), /Nothing to change/, 'same strain');

  // a run never rewrites a day before today: that work is done. Those days keep what they say, and the run goes on past them
  EDIT.setToday('2026-11-05');
  const p1 = okR(EDIT.prerollAmount(W, g, { date: '2026-11-05', strain: 'VOODOO', size: '1g', n: 450 }), 'run from Thursday, today Thursday');
  assert.deepEqual([cellsOf(p1), p1.intent, p1.summary], [[[3, 7]], 'VOODOO 1g pre-rolls 600 to 450, every day of the run from today',
    'Writes 1 cell: 1G PREROLL- 450 on Thu (Mon to Tue are past and keep their amounts)'], 'Mon and Tue are past');
  EDIT.setToday('2026-11-03');
  const p2 = okR(EDIT.prerollAmount(W, g, { date: '2026-11-05', strain: 'VOODOO', size: '1g', n: 450 }), 'run from Thursday, today Tuesday');
  assert.deepEqual([cellsOf(p2), p2.summary], [[[5, 3], [3, 7]], 'Writes 2 cells: 1G PREROLL- 450 on Tue, Thu (Mon is past and keeps its amount)']);
  no(EDIT.prerollAmount(W, g, { date: '2026-11-02', strain: 'VOODOO', size: '1g', n: 450 }), /Mon Nov 2 is already past, so a change from it can't follow the run/, 'a run is never changed from a past day');
  const p3 = okR(EDIT.prerollAmount(W, g, { date: '2026-11-02', strain: 'VOODOO', size: '1g', n: 450, only: true }), 'only the past Monday');
  assert.deepEqual([cellsOf(p3), p3.intent], [[[6, 1]], 'VOODOO 1g pre-rolls 600 to 450, only Mon Nov 2'], 'a past day of this week can still be changed on its own');
  const p4 = okR(EDIT.prerollAmount(W, g, { date: '2026-11-05', strain: 'VOODOO', size: '1g', n: 450, only: true }), 'only Thursday, today Tuesday');
  assert.deepEqual([cellsOf(p4), p4.summary], [[[3, 7]], 'Writes 1 cell: 1G PREROLL- 450 on Thu'], 'only this day says nothing about past days');
  const j4 = okR(EDIT.jarStrain(W, g, { date: '2026-11-03', strain: 'BLACK MAGIC', to: 'TEA PARTY' }), 'jars from Tuesday, today Tuesday');
  assert.deepEqual([cellsOf(j4), j4.intent, j4.summary], [[[6, 2]], 'Jars BLACK MAGIC to TEA PARTY, every day of the run from today',
    'Writes 1 cell: TEA PARTY in place of BLACK MAGIC on Tue (Mon is past and keeps its strain)']);
  EDIT.setToday('2026-11-05');
  no(EDIT.jarStrain(W, g, { date: '2026-11-03', strain: 'BLACK MAGIC', to: 'TEA PARTY' }), /Tue Nov 3 is already past/, 'jars: never a run from a past day');
  const j5 = okR(EDIT.jarStrain(W, g, { date: '2026-11-04', strain: 'SMOOTHIE', to: 'ZOZA' }), 'a past day whose run is only that day');
  assert.deepEqual([cellsOf(j5), j5.intent], [cellsOf(j3), 'Jars SMOOTHIE to ZOZA, every day of the run'], 'nothing else to follow, so it is allowed');
  EDIT.setToday('2026-11-02');

  // one-line tasks: reworded in capitals; the kind of job must stay the same unless asked
  const n1 = okR(EDIT.taskText(W, g, { date: '2026-11-03', cell: [7, 2], text: 'stage dec drop 2 for nabis' }), 'Nabis line');
  assert.deepEqual([n1.ops[0].expect, n1.ops[0].text, n1.ops[0].find.day, n1.reads[0]],
    ['STAGE DEC DROP 3 FOR NABIS', 'STAGE DEC DROP 2 FOR NABIS', 1, 'Tue Nov 3: Orders & Nabis, DEC DROP 2']);
  no(EDIT.taskText(W, g, { date: '2026-11-03', cell: [7, 2], text: 'DEC DROP 3' }), /move this from Orders & Nabis to Supplies & other/, 'a Nabis line that would read as Other');
  okR(EDIT.taskText(W, g, { date: '2026-11-03', cell: [7, 2], text: 'DEC DROP 3', anyKind: true }), 'unless that is asked for');
  const t1 = okR(EDIT.taskText(W, g, { date: '2026-11-04', cell: [5, 4], text: 'TBD - TESTING SCHEDULED FOR DEC DROP 2-  TIDEBANGER, ANTIDOTE, VOODOO' }), 'testing list');
  assert.equal(t1.reads[0], 'Wed Nov 4: Testing, DEC DROP 2: TIDEBANGER, ANTIDOTE, VOODOO', 'the new strain list reads back');
  no(EDIT.taskText(W, g, { date: '2026-11-02', cell: [4, 0], text: 'PREROLLS- GRIND' }), /more than one cell/, 'a pre-roll job with its strain rows');
  no(EDIT.taskText(W, g, { date: '2026-11-03', cell: [7, 2], text: '  ' }), /Type the new wording/, 'empty wording');
  no(EDIT.taskText(W, g, { date: '2026-11-03', cell: [9, 9], text: 'X' }), /Couldn't find that line/, 'a cell with no item');
  assert.equal(t1.ops[0].text, 'TBD - TESTING SCHEDULED FOR DEC DROP 2-  TIDEBANGER, ANTIDOTE, VOODOO', 'her double space is kept');
  assert.deepEqual([EDIT.wording('FOO  BAR baz ', 'FOO  BAR ', false), EDIT.wording('FOO  baz ', 'FOO  BAR ', false), EDIT.wording('A\r\nb', 'A\r\nX', false), EDIT.wording('  new  words ', 'OLD', false),
    EDIT.wording('Keep  me', 'Keep  it', true)], ['FOO  BAR BAZ', 'FOO  BAZ ', 'A\r\nB', 'NEW WORDS', 'Keep  me'], 'only the changed stretch is tidied');
  // a past week: hidden in the sheet, so no edit is built for it
  EDIT.setToday('2026-11-09');
  no(EDIT.prerollAmount(W, g, { date: '2026-11-05', strain: 'VOODOO', size: '1g', n: 450, only: true }), /week is over/, 'last week');
  no(EDIT.taskText(W, g, { date: '2026-11-03', cell: [7, 2], text: 'stage dec drop 2 for nabis' }), /week is over/, 'last week, wording');
  assert.deepEqual([EDIT.pastDay('2026-11-08'), EDIT.pastDay('2026-11-09'), EDIT.pastDay('2026-11-15')], [true, false, false]);
  EDIT.setToday('2026-11-02');

  // Who's on: written the way Victoria writes it, and read back by the board's own crew reader
  const crewT = (date, cell, people) => EDIT.crew(W, g, { date, cell, people });
  const c1 = okR(crewT('2026-11-02', [2, 0], [{ name: 'Lorenzo', st: 'off' }, { name: 'Justin', st: 'Distro' }]), 'A3 crew line');
  assert.deepEqual([c1.ops[0].expect, c1.ops[0].text, c1.intent], ['JUSTIN DISTRO / LORENZO TRIM', 'LORENZO OFF / JUSTIN DISTRO', "Who's on, Mon Nov 2: LORENZO OFF / JUSTIN DISTRO"]);
  assert.equal(okR(crewT('2026-11-03', [2, 2], [{ name: 'JUSTIN', st: 'DISTRO' }, { name: 'NOURI', st: 'DISTRO' }]), 'two on distro').ops[0].text, 'JUSTIN & NOURI DISTRO');
  assert.equal(okR(crewT('2026-11-03', [2, 2], [{ name: 'JUSTIN', st: 'TRIM' }, { name: 'LORENZO', st: 'TRIM' }]), 'two trimming').ops[0].text, 'JUSTIN TRIM / LORENZO TRIM',
    '"JUSTIN & LORENZO TRIM" would not read as Who\'s on, so each person gets a status');
  assert.equal(okR(crewT('2026-11-08', [2, 12], [{ name: 'JUSTIN', st: 'OFF' }, { name: 'NOURI', st: 'OFF' }, { name: 'LORENZO', st: 'OOO' }]), 'Sunday').ops[0].text, 'JUSTIN OFF / NOURI OFF / LORENZO OOO');
  assert.equal(okR(crewT('2026-11-02', [3, 0], [{ name: 'NOURI', st: 'On call', note: 'distro work' }]), 'on call').ops[0].text, 'NOURI ON CALL FOR DISTRO WORK');
  // anyone the sheet's lines name can go on the line, out or working from home (Victoria, 2026-11-19: "i just need to add me,
  // scott and britt out for wednesday 12/2")
  assert.equal(okR(crewT('2026-11-02', [2, 0], [{ name: 'LORENZO', st: 'DISTRO' }, { name: 'VIC', st: 'OOO' }, { name: 'SCOTT', st: 'OOO' }, { name: 'BRITT', st: 'OOO' }]), 'three managers out').ops[0].text,
    'LORENZO DISTRO / VIC/SCOTT/BRITT OOO', 'three sharing a status are grouped the way she groups them, and the line reads back');
  assert.equal(okR(crewT('2026-11-02', [2, 0], [{ name: 'LORENZO', st: 'DISTRO' }, { name: 'VIC', st: 'OOO' }, { name: 'SCOTT', st: 'OOO' }]), 'two out').ops[0].text, 'LORENZO DISTRO / VIC OOO / SCOTT OOO');
  assert.equal(okR(crewT('2026-11-02', [2, 0], [{ name: 'JUSTIN', st: 'DISTRO' }, { name: 'VIC', st: 'WFH' }]), 'working from home').ops[0].text, 'JUSTIN DISTRO / VIC WFH');
  assert.deepEqual(crew('LORENZO DISTRO / VIC/SCOTT/BRITT OOO'), ['BRITT OOO, LORENZO DISTRO, SCOTT OOO, VIC OOO', '', false]);
  assert.deepEqual([WEEK.PEOPLE.slice(0, 4), WEEK.PEOPLE.includes('VIC') && WEEK.PEOPLE.includes('SCOTT') && WEEK.PEOPLE.includes('BRITT'), new Set(WEEK.PEOPLE).size === WEEK.PEOPLE.length],
    [WEEK.ROSTER, true, true], 'the pickers offer the crew first, then everyone else the sheet names, each once');
  { const fU = html.slice(html.indexOf('function edPickUse('), html.indexOf('function edPickUse(') + 900);
    assert.ok(/const ED_ST = \[[^\n]*\['OOO', 'Out'\], \['WFH', 'WFH'\]\];/.test(html) && /WEEK\.ROSTER\.includes\(n\) \? 'DISTRO' : 'OOO'/.test(fU) && (html.match(/WEEK\.PEOPLE\.filter\(n => !D\.people\.some/g) || []).length === 2 && /const edWho = n => n === 'VIC' \? 'Victoria' : n === 'CC' \? 'CC' : cap\(n\);/.test(html),
      "Who's on forms: Out and WFH are picks, anyone the sheet names can be added (the crew as Distro, others as Out), and VIC is shown as Victoria"); }
  assert.equal(okR(crewT('2026-11-02', [2, 0], [{ name: 'DREA', st: 'LEAD' }, { name: 'JUSTIN', st: 'OFF' }]), 'lead').ops[0].text, 'DREA DISTRO LEAD / JUSTIN OFF');
  no(crewT('2026-11-02', [2, 0], [{ name: 'LORENZO', st: 'TRIM' }]), /couldn't read that line back/, '"LORENZO TRIM" alone reads as a task, not Who\'s on');
  no(crewT('2026-11-02', [2, 0], [{ name: 'LORENZO', st: 'NAPPING' }]), /Pick a status/, 'an unknown status');
  no(crewT('2026-11-02', [2, 0], [{ name: 'JUSTIN', st: 'DISTRO' }, { name: 'LORENZO', st: 'TRIM' }]), /Nothing to change/, 'the line already says that');
  no(crewT('2026-11-03', [7, 2], [{ name: 'JUSTIN', st: 'OFF' }]), /Who's on line/, 'a Nabis line is not a crew line');

  // verify refuses what the board would read differently, or cells that are not what this page read
  const bad = (ops, check, re, why) => { const v = EDIT.verify(g, ops, check); assert.equal(v.ok, false, why); assert.ok(v.problems.some(p => re.test(p)), `${why}: ${v.problems.join(' | ')}`); };
  const ownerAt = (r, c) => { if (!(c % 2)) return undefined; for (let k = r; k > 1; k--) if ((g[k] || [])[c - 1]) return g[k][c - 1]; return ''; };
  const op = (r, c, expect, text, extra = {}) => Object.assign({ tab: 'DISTRO PIPELINE', r, c, expect, text, find: Object.assign({ week: HEAD, day: c >> 1 }, c % 2 ? { owner: ownerAt(r, c) } : {}), number: false }, extra);
  const vcheck = { kind: 'prerolls', start: '2026-11-02', strain: 'VOODOO', size: '1g', n: 450 };
  assert.ok(EDIT.verify(g, v1.ops, v1.check).ok, 'the builder\'s own ops verify');
  bad([op(6, 1, '1G PREROLL- 650', '1G PREROLL- 450')], vcheck, /changed in the sheet since/, 'a stale expect');
  bad([op(6, 1, '1G PREROLL- 600', '1G PREROLL- 450', { find: { week: HEAD, day: 0 } })], vcheck, /item it belongs to/, 'no owner');
  bad([op(6, 1, '1G PREROLL- 600', '1G PRE-ROLL- 450')], vcheck, /read differently/, 'words around the amount changed');
  bad([op(9, 0, JAR('BLACK MAGIC'), JAR('TEA PARTY').replace('VERIFICATION', 'VERIFY'))], { kind: 'jars', start: '2026-11-02', strain: 'BLACK MAGIC', to: 'TEA PARTY' }, /read differently/, 'words around the strain changed');
  bad([op(8, 1, '1G PREROLL- 700', '1G PREROLL- 450')], vcheck, /Mon Nov 2 would read differently/, 'a cell of another strain');
  bad([op(1, 0, 'NOVEMBER, MONDAY 2ND', 'NOVEMBER, MONDAY 3RD')], vcheck, /not inside a week/, 'a week header');
  bad([op(6, 1, '1G PREROLL- 600', '1G PREROLL- 450', { find: { week: HEAD, day: 3 } })], vcheck, /labelled with its week and day/, 'the wrong day');
  bad([op(6, 1, '1G PREROLL- 600', '1G PREROLL- 450', { find: { week: 'NOVEMBER, MONDAY 9TH', day: 0 } })], vcheck, /labelled with its week and day/, 'the wrong week header');
  bad([op(11, 0, '', 'NEW TASK')], { kind: 'task', start: '2026-11-02' }, /only cells that already hold something/, 'an empty cell');
  {
    const gO = EDIT.apply(g, [{ r: 6, c: 14, text: 'X' }]), v = EDIT.verify(gO, [op(6, 14, 'X', 'Y')], vcheck);
    assert.ok(!v.ok && v.problems.some(p => /columns A to N/.test(p)), 'past column N');
  }
  bad(Array.from({ length: 21 }, (_, i) => op(6, 1, '1G PREROLL- 600', '1G PREROLL- 45' + i)), vcheck, /at most 20 cells/, 'too many cells');
  bad([op(6, 1, '1G PREROLL- 600', '1G PREROLL- 450'), op(6, 1, '1G PREROLL- 600', '1G PREROLL- 451')], vcheck, /changed twice/, 'one cell twice');
  bad([op(7, 2, 'STAGE DEC DROP 3 FOR NABIS', 'TIDE')], { kind: 'task', start: '2026-11-02', type: 'orders' }, /move this from|read differently/, 'a reword that turns into a strain row');

  assert.deepEqual([EDIT.kindsFor(W[0].days[0].items.find(i => i.type === 'prerolls')), EDIT.kindsFor(W[0].days[0].items.find(i => i.type === 'jars')),
    EDIT.kindsFor(W[0].days[0].items.find(i => i.type === 'crew')), EDIT.kindsFor(W[0].days[1].items.find(i => i.type === 'orders'))],
  [['prerollAmount'], ['jarStrain'], ['crew', 'taskText'], ['taskText']], 'the edits each item offers');

  // supplies: counts as numbers, STATUS / PAR / NOTES as text, never TOTAL QTY; the row found by item + category, the column by header
  const sup1 = (item, header, value) => EDIT.supply(sp, { item, header, value });
  const s1 = okR(sup1(jar, '23RD', 50000), 'a site count');
  assert.deepEqual(s1.ops, [{ tab: 'DISTRO SUPPLY', r: 1, c: 5, expect: '50352', text: '50000', find: { item: 'Jar - 3.5g', category: 'JAR', header: '23RD' }, number: true }]);
  assert.deepEqual([s1.intent, s1.reads], ['Jar - 3.5g: 23RD count 50352 to 50000', ['Jar - 3.5g: 23RD count 50000']]);
  assert.deepEqual(okR(sup1(jar, 'portal', '12'), 'an empty count').ops[0], { tab: 'DISTRO SUPPLY', r: 1, c: 7, expect: '', text: '12', find: { item: 'Jar - 3.5g', category: 'JAR', header: 'PORTAL' }, number: true },
    'a count may fill an empty cell');
  no(sup1(bl, '25TH', '1,200'), /Nothing to change/, '"1,200" is 1200');
  no(sup1(bundle, 'VOID', 7), /has words in it/, 'a count with words is left to the sheet');
  no(sup1(jar, '23RD', -5), /as a number/, 'a negative count');
  const st1 = okR(sup1(lid, 'status', 'in stock'), 'status');
  assert.deepEqual([st1.ops[0].expect, st1.ops[0].text, st1.ops[0].number, st1.ops[0].find.category], ['Running Low', 'IN STOCK', false, 'LIDS']);
  no(sup1(lid, 'STATUS', 'maybe'), /Pick a status/, 'not a status');
  const par = okR(sup1(jar, 'PAR', '25,000'), 'PAR');
  assert.deepEqual([par.ops[0].expect, par.ops[0].text, par.ops[0].number, par.ops[0].find.header], ['20,000', '25000', true, 'PAR'], 'PAR goes as a number; its header is named without the sheet\'s trailing space');
  assert.equal(okR(sup1(jar, 'NOTES', '  50K jar order   arrives Friday '), 'notes').ops[0].text, '50K jar order arrives Friday');
  no(sup1(jar, 'NOTES', ''), /later release/, 'a note is not emptied in 1a');
  // an item listed twice (same name and category) can't be told apart by the save program
  const twin = Object.assign({}, sp, { items: [...sp.items, Object.assign({}, jar, { r: 99 })], grid: Object.assign([], sp.grid, { 99: sp.grid[jar.r] }) });
  no(EDIT.supply(twin, { item: jar, header: '23RD', value: 5 }), /listed twice/, 'a twin row');
  assert.equal(EDIT.listedTwice(sp, jar), false);
  no(sup1(bl, 'NOTES', 'new note'), /no NOTES in the sheet yet/, 'release 1a does not fill an empty note');
  no(sup1(jar, 'TOTAL QTY', 1), /sheet's own sum/, 'TOTAL QTY');
  no(sup1(jar, 'Vendor', 'X'), /Only the site counts/, 'vendor');
  {
    const bs = (ops, re, why) => { const v = EDIT.verify(sp.grid, ops, { kind: 'supply', tab: 'DISTRO SUPPLY' }); assert.equal(v.ok, false, why); assert.ok(v.problems.some(p => re.test(p)), `${why}: ${v.problems.join(' | ')}`); };
    const sop = (c, header, text, number, extra = {}) => Object.assign({ tab: 'DISTRO SUPPLY', r: 1, c, expect: sp.grid[1][c], text, find: { item: 'Jar - 3.5g', category: 'JAR', header }, number }, extra);
    assert.ok(EDIT.verify(sp.grid, s1.ops, s1.check).ok);
    bs([sop(4, '23RD', '5', true)], /not under 23RD/, 'a header that is not the cell\'s column');
    bs([sop(2, 'TOTAL QTY', '5', true)], /never written/, 'TOTAL QTY by hand');
    bs([sop(5, '23RD', '5', false)], /written as a number/, 'a count sent as text');
    bs([sop(5, '23RD', '5', true, { find: { item: 'Lid - 1g', category: 'JAR', header: '23RD' } })], /row of the item it names/, 'another item\'s name');
  }
  const acc1 = SUP.parse('Column 1,ITEM,TOTAL QTY,STATUS,PAR ,23RD,25TH,PORTAL,MYLARS,Vendor ,NOTES\nWizzy Lego,ACCESSORY,1560,IN STOCK,,,,1560,,,', 'ACCESSORY SUPPLY');
  no(EDIT.supply(acc1, { item: acc1.items[0], header: 'PAR', value: 100 }), /no PAR in the sheet yet/, 'an empty PAR');
  assert.equal(okR(EDIT.supply(acc1, { item: acc1.items[0], header: 'MYLARS', value: 3 }), 'accessory count').ops[0].tab, 'ACCESSORY SUPPLY');
  console.log('edit model: pre-roll amounts, jar strains, task wording, Who\'s on and supplies build and read back right');

  // release 1b, adding a line: it goes in the row under the day's last line (never a new row), names that last line and a
  // line of the same kind to take the look from (CONTRACT.md "Op: add a line"), and the day must read as before plus it
  {
    EDIT.setToday('2026-11-02');
    const D = k => `2026-11-0${2 + k}`;   // Mon Nov 2 + k days
    const TIDE_JAR = 'SORT/PACKAGE TO JARS (ADD VERIFICATION STICKER): \nTIDE--- 3.5G & 1.5G BUDTENDER SAMPLE', TESTING = 'TBD - TESTING SCHEDULED FOR DEC DROP 2-  TIDEBANGER, ANTIDOTE';
    const NABIS = { date: D(1), text: 'STAGE DEC DROP 3 FOR NABIS' }, at1 = o => EDIT.a1(o.r, o.c);
    // where each day's line goes: the row under its last line, whatever column that line is in
    const sl = [0, 1, 2, 3, 4, 5, 6].map(k => EDIT.slotOf(W, g, D(k)));
    assert.deepEqual(sl.map(s => EDIT.a1(s.r, s.c)), ['A12', 'C9', 'E7', 'G8', 'I4', 'K7', 'M4'], 'each day: the row under its last line');
    assert.deepEqual(sl.map(s => [s.after, s.afterOwner, s.full]).slice(0, 3), [[TIDE_JAR, '', false], ['STAGE DEC DROP 3 FOR NABIS', '', false], [TESTING, '', false]]);
    const s9 = EDIT.slotOf(W, g, '2026-11-09'), s10 = EDIT.slotOf(W, g, '2026-11-10');
    assert.deepEqual([s9.r, s9.after, s9.afterOwner, s9.full, s9.lastWeek], [15, '1G PREROLL- 600', 'VOODOO', true, true],
      'the last week ends after its last row holding text: Monday Nov 9 is full; its last line is in the right column, with its owner');
    assert.deepEqual([s10.r, s10.after, s10.afterOwner, s10.full], [13, '', '', false], 'an empty day: the row under the header');

    // Copy a line: one-line items only, no Who's on lines, nothing the day has already
    assert.deepEqual(EDIT.addSources(W, g, D(3)).map(s => [s.label, s.text]), [['Tue Nov 3', 'STAGE DEC DROP 3 FOR NABIS'],
      ['Wed Nov 4', 'PREROLLS- GRIND, PRODUCE, PACKAGE'], ['Wed Nov 4', TESTING], ['Fri Nov 6', 'MAKE SURE SUPPLY COUNTS ARE ON POINT FOR 25TH & 23RD!!']],
    'what Thursday can copy');
    const cp = okR(EDIT.addItem(W, g, { mode: 'copy', date: D(3), source: NABIS }), 'copy the Tuesday Nabis line to Thursday');
    assert.deepEqual(cp.ops, [{ kind: 'add', tab: 'DISTRO PIPELINE', r: 7, c: 6, expect: '', text: 'STAGE DEC DROP 3 FOR NABIS',
      find: { week: HEAD, day: 3, after: 'DEC DROP 1', afterOwner: '' }, like: { week: HEAD, day: 1, text: 'STAGE DEC DROP 3 FOR NABIS' }, number: false }],
    'the op as CONTRACT.md has it');
    assert.deepEqual([cp.intent, cp.summary, cp.reads, cp.cells[0].range, cp.cells[0].like], ['Add to Thu Nov 5: STAGE DEC DROP 3 FOR NABIS',
      'Adds 1 line: STAGE DEC DROP 3 FOR NABIS on Thu (G8), styled like C8', ['Thu Nov 5: Orders & Nabis, DEC DROP 3'], 'G8:H8', 'C8']);
    {
      const thu = PIPE.parse(EDIT.apply(g, cp.ops))[0].days[3].items;
      assert.deepEqual(thu.map(i => [i.type, i.cell]), [['prerolls', null], ['other', [6, 6]], ['orders', [7, 6]]], 'Thursday reads as before plus the new line');
      assert.equal(JSON.stringify(g), frozen, 'apply works on a copy');
    }
    const cp3 = okR(EDIT.addItem(W, g, { mode: 'copy', date: D(3), days: [D(5), D(3), D(4)], source: NABIS, text: 'stage dec drop 1 for nabis' }), 'reworded, on three days');
    assert.deepEqual(cp3.ops.map(o => [at1(o), o.text, o.find.after, o.like.day]), [['G8', 'STAGE DEC DROP 1 FOR NABIS', 'DEC DROP 1', 1],
      ['I4', 'STAGE DEC DROP 1 FOR NABIS', 'MAKE SURE SUPPLY COUNTS ARE ON POINT FOR 25TH & 23RD!!', 1], ['K7', 'STAGE DEC DROP 1 FOR NABIS', 'VOODOO', 1]]);
    assert.deepEqual([cp3.summary, cp3.reads.length], ['Adds 3 lines: STAGE DEC DROP 1 FOR NABIS on Thu to Sat (G8, I4, K7), styled like C8', 3]);
    no(EDIT.addItem(W, g, { mode: 'copy', date: D(3), source: NABIS, text: 'DEC DROP 3' }), /move this from Orders & Nabis to Supplies & other/, 'a reworded copy that changes lane');
    no(EDIT.addItem(W, g, { mode: 'copy', date: D(1), source: NABIS }), /Tue already has a line that says exactly that/, 'a twin line on the day');
    no(EDIT.addItem(W, g, { mode: 'copy', date: D(3), days: [D(3), D(3)], source: NABIS }), /one line can be added to each day/, 'two lines on one day');
    no(EDIT.addItem(W, g, { mode: 'copy', date: D(3), days: [D(3), '2026-11-10'], source: NABIS }), /same week/, 'a day of another week');
    no(EDIT.addItem(W, g, { mode: 'copy', date: D(3), source: { date: D(1), text: 'NOT IN THE SHEET' } }), /isn't in the sheet the same way/, 'a line that is gone');
    no(EDIT.addItem(W, g, { mode: 'copy', date: D(3), source: { date: D(0), text: 'JUSTIN DISTRO / LORENZO TRIM' } }), /Who's on lines aren't copied/, 'a Who\'s on line');
    no(EDIT.addItem(W, g, { mode: 'copy', date: D(3), source: { date: D(0), text: 'PREROLLS- GRIND, PRODUCE, PACKAGE, ADD BATCH LABEL (ADD VERIFICATION STICKER)' } }),
      /more than one cell/, 'a pre-roll job with its strain rows');
    no(EDIT.addItem(W, g, { mode: 'copy', date: D(3), source: NABIS, text: '   ' }), /Type what the new line should say/, 'no words');

    // Jars: the nearest "STRAIN --- products" jar line with only the strain changed (Wednesday's own is the older style)
    const jr = okR(EDIT.addItem(W, g, { mode: 'jars', date: D(0), days: [D(0), D(1), D(2)], strain: 'tea  party' }), 'TEA PARTY jars, Mon to Wed');
    assert.deepEqual(jr.ops.map(o => [at1(o), o.text, o.like, o.find.after]), [['A12', JAR('TEA PARTY'), { week: HEAD, day: 0, text: JAR('BLACK MAGIC') }, TIDE_JAR],
      ['C9', JAR('TEA PARTY'), { week: HEAD, day: 1, text: JAR('BLACK MAGIC') }, 'STAGE DEC DROP 3 FOR NABIS'],
      ['E7', JAR('TEA PARTY'), { week: HEAD, day: 1, text: JAR('BLACK MAGIC') }, TESTING]]);
    assert.deepEqual([jr.summary, jr.reads], ['Adds 3 lines: TEA PARTY jars on Mon to Wed (A12, C9, E7), styled like A10, C7',
      ['Mon Nov 2: jars of TEA PARTY', 'Tue Nov 3: jars of TEA PARTY', 'Wed Nov 4: jars of TEA PARTY']]);
    {
      const wk = PIPE.parse(EDIT.apply(g, jr.ops))[0];
      assert.deepEqual(wk.days[0].items.filter(i => i.type === 'jars').map(i => i.lines.map(l => l.strain)), [['BLACK MAGIC', 'TIDE', 'TEA PARTY']],
        'Monday: the line joins the jar run the day ends with');
      assert.deepEqual(wk.days[1].items.map(i => i.type).slice(-2), ['orders', 'jars'], 'Tuesday: a jar run of its own under the Nabis line');
    }
    // a line marked urgent in the sheet (red fill) never lends its look: the next nearest one does, and Copy doesn't list it
    const urgent = (r, c) => r === 6 && c === 2;   // C7, Tuesday's jar line
    assert.equal(okR(EDIT.addItem(W, g, { mode: 'jars', date: D(1), strain: 'TEA PARTY', avoid: urgent }), 'past an urgent line').cells[0].like, 'A10');
    assert.ok(!EDIT.addSources(W, g, D(3), (r, c) => r === 7 && c === 2).some(s => s.text === 'STAGE DEC DROP 3 FOR NABIS'), 'an urgent line is not offered to copy');
    no(EDIT.addItem(W, g, { mode: 'jars', date: D(1), strain: 'BLACK MAGIC' }), /BLACK MAGIC jars are already on Tue/, 'a strain the day lists already');
    no(EDIT.addItem(W, g, { mode: 'jars', date: D(2), strain: 'smoothie' }), /SMOOTHIE jars are already on Wed/, 'also in the older style');
    no(EDIT.addItem(W, g, { mode: 'jars', date: D(3), strain: 'TEA & PARTY' }), /Type the strain name/, 'a bad strain name');
    no(EDIT.addItem(W, g, { mode: 'jars', date: D(3), strain: 'THE VOID' }), /read the new line as Orders & Nabis, not jars/, '"THE VOID" reads as an order');

    // Who's on: only for a day without one, in the look of the nearest Who's on line (an On call line for On call)
    const wo = okR(EDIT.addItem(W, g, { mode: 'crew', date: D(3), people: [{ name: 'Drea', st: 'lead' }] }), "Who's on, Thursday");
    assert.deepEqual([wo.ops[0].text, at1(wo.ops[0]), wo.ops[0].like, wo.reads], ['DREA DISTRO LEAD', 'G8', { week: HEAD, day: 1, text: 'LOREZNO & JUSTIN DISTRO' },
      ["Thu Nov 5, Who's on: DREA LEAD"]]);
    const oc = okR(EDIT.addItem(W, g, { mode: 'crew', date: D(4), people: [{ name: 'NOURI', st: 'On call', note: 'distro work' }] }), 'On call, Friday');
    assert.deepEqual([oc.ops[0].text, oc.ops[0].like.text], ['NOURI ON CALL FOR DISTRO WORK', 'NOURI ON CALL FOR PORTAL WORK']);
    no(EDIT.addItem(W, g, { mode: 'crew', date: D(0), people: [{ name: 'DREA', st: 'LEAD' }] }), /Mon already has a Who's on line/, 'a day with a Who\'s on line');
    no(EDIT.addItem(W, g, { mode: 'crew', date: D(3), people: [] }), /Pick at least one person/, 'nobody');

    // only today or later, never a hidden week, never a full day
    EDIT.setToday('2026-11-04');
    no(EDIT.addItem(W, g, { mode: 'jars', date: D(3), days: [D(1), D(3)], strain: 'TEA PARTY' }), /Tue Nov 3 is already past/, 'a day before today');
    okR(EDIT.addItem(W, g, { mode: 'jars', date: D(2), strain: 'TEA PARTY' }), 'today itself, in the look of a past day of the week');
    assert.deepEqual([EDIT.beforeToday('2026-11-03'), EDIT.beforeToday('2026-11-04')], [true, false]);
    EDIT.setToday('2026-11-09');
    no(EDIT.addItem(W, g, { mode: 'jars', date: D(3), strain: 'TEA PARTY' }), /week is over/, 'a past week');
    no(EDIT.addItem(W, g, { mode: 'jars', date: '2026-11-09', strain: 'TEA PARTY' }),
      /^Monday, Nov 9 is in the last week in the sheet, and that day has no row left under its last line\. Add the line in the sheet\.$/, 'a full day in the last week');
    no(EDIT.addItem(W, g, { mode: 'jars', date: '2026-11-10', strain: 'TEA PARTY' }), /no jar line .* to copy the look from/, 'no jar line to copy the look from');
    EDIT.setToday('2026-11-02');
    {
      const g2 = EDIT.apply(g, [{ r: 11, c: 0, text: 'LABEL PREROLLS WITH THC%' }]);
      no(EDIT.addItem(PIPE.parse(g2), g2, { mode: 'copy', date: D(0), source: NABIS }),
        /^Monday, Nov 2 has no empty row left under its last line in the sheet\. Add a row at the bottom of that week in the sheet, then try again\.$/, 'a full day');
    }

    // verify: an added line only into the empty pair under the day's last line, which must be the line the op names
    const addOp = (r, c, text, after, extra = {}) => Object.assign({ kind: 'add', tab: 'DISTRO PIPELINE', r, c, expect: '', text,
      find: { week: HEAD, day: c >> 1, after, afterOwner: '' }, like: { week: HEAD, day: 1, text: 'STAGE DEC DROP 3 FOR NABIS' }, number: false }, extra);
    const ac = { kind: 'add', start: '2026-11-02', adds: [{ day: 3, mode: 'copy', type: 'orders' }, { day: 4, mode: 'copy', type: 'orders' }] };
    assert.ok(EDIT.verify(g, cp.ops, cp.check).ok && EDIT.verify(g, jr.ops, jr.check).ok, "the builder's own adds verify");
    bad([addOp(6, 6, 'STAGE DEC DROP 3 FOR NABIS', 'DEC DROP 1')], ac, /G7 is not empty in the sheet/, 'a filled slot');
    bad([addOp(8, 6, 'STAGE DEC DROP 3 FOR NABIS', 'DEC DROP 1')], ac, /G9 is not the first empty row under Thu Nov 5's last line/, 'a row lower down');
    {
      const g3 = EDIT.apply(g, [{ r: 5, c: 8, text: 'LABEL PREROLLS WITH THC%' }]), v = EDIT.verify(g3, [addOp(3, 8, 'STAGE DEC DROP 3 FOR NABIS', 'LABEL PREROLLS WITH THC%')], ac);
      assert.ok(!v.ok && v.problems.some(p => /I4 is not the first empty row under Fri Nov 6's last line/.test(p)), 'a gap above the last line');
    }
    bad([addOp(7, 6, 'STAGE DEC DROP 3 FOR NABIS', 'TIDE')], ac, /Thu Nov 5 ends with a different line in the sheet/, 'a stale after');
    bad([addOp(7, 6, 'STAGE DEC DROP 3 FOR NABIS', 'DEC DROP 1', { find: { week: HEAD, day: 3, after: 'DEC DROP 1', afterOwner: 'VOODOO' } })], ac, /ends with a different line/, 'a stale owner');
    bad([addOp(12, 2, 'STAGE DEC DROP 3 FOR NABIS', '')], ac, /C13 is not empty in the sheet/, 'a header row');
    bad([addOp(7, 7, 'STAGE DEC DROP 3 FOR NABIS', 'DEC DROP 1')], ac, /not the first column of a day/, 'the right column');
    bad([addOp(7, 6, 'STAGE DEC DROP 3 FOR NABIS', 'DEC DROP 1', { expect: 'X' })], ac, /not sent as a new line/, 'an add that expects text');
    bad([addOp(7, 6, 'STAGE DEC DROP 3 FOR NABIS', 'DEC DROP 1', { like: { week: HEAD, day: 1, text: 'GONE' } })], ac, /copies its look from isn't in the sheet/, 'a look line that is gone');
    bad([addOp(7, 6, 'STAGE DEC DROP 3 FOR NABIS', 'DEC DROP 1', { like: { week: 'NOVEMBER, MONDAY 9TH', day: 0, text: 'VOODOO' } })], ac, /is not a one-line item/, 'a look line with a detail beside it');
    bad([addOp(7, 6, 'STAGE DEC DROP 3 FOR NABIS', 'DEC DROP 1', { like: { week: 'NOVEMBER, MONDAY 99TH', day: 1, text: 'STAGE DEC DROP 3 FOR NABIS' } })], ac, /copies its look from isn't/, 'a look line in a week the sheet does not have');
    bad([addOp(7, 6, 'DEC DROP 3', 'DEC DROP 1')], ac, /move this from Orders & Nabis to Supplies & other/, 'a copy that changes lane');
    bad([addOp(7, 6, 'STAGE DEC DROP 3 FOR NABIS', 'DEC DROP 1'), op(6, 1, '1G PREROLL- 600', '1G PREROLL- 450')], ac, /saved separately/, 'an add with a rewrite');
    bad([addOp(7, 6, 'STAGE DEC DROP 3 FOR NABIS', 'DEC DROP 1'), addOp(7, 6, 'STAGE DEC DROP 2 FOR NABIS', 'DEC DROP 1')], ac, /changed twice|one line can be added/, 'two adds on one day');
    bad(Array.from({ length: 11 }, (_, i) => addOp(7, 6, 'LINE ' + i, 'DEC DROP 1')), ac, /at most 20 cells; this one changes 22/, 'eleven adds are 22 cells');
    bad([addOp(7, 6, 'STAGE DEC DROP 3 FOR NABIS', 'DEC DROP 1', { kind: 'unadd' })], ac, /only add a line/, 'the page never sends an undo of its own');
    bad([op(11, 0, '', 'NEW TASK')], { kind: 'task', start: '2026-11-02' }, /only cells that already hold something/, 'a 1a op into an empty cell is still refused');
    console.log("adding a line: slots under each day's last line, Copy, Jars and Who's on build and read back; past, full, twin, lane and look refusals hold");
  }
}

// editing a batch (release 1c): the ops the Batches card sends for the BATCH LABEL SHEET, on a made-up tab read as CSV
// (made-up UIDs and strains). Found by METRC UID and header, never by row; expect is the cell's shown text; only fields
// that changed; dates and counts flagged; and the save program's own shape check (rules.js checkOps) accepts them.
{
  const R = await import('../supabase/functions/pipeline-sheet-write/rules.js');
  const HEAD = ['STATUS', 'STRAIN', 'ITEM', 'CLASS', 'CROSS', 'HRVST DATE', 'PCKG DATE', 'PRODUCTION BATCH', 'CULT LIC', 'DISTRO LIC',
    'TESTED BY', 'THC', 'CBD', 'TOTAL CANNA', 'METRC UID', 'COA LINK', 'TOTAL UNITS', 'BUDTENDER UNITS', 'CASES',
    'QTY MADE IN DISTRU', 'RECIEVE DATE', 'TEST DATE', 'COA RETURN DATE', 'NABIS P/U DATE'];
  const UID = k => '1A40000000000000000' + String(900 + k).padStart(5, '0');   // made up
  const col = h => HEAD.indexOf(h);
  const rowOf = cells => { const r = HEAD.map(() => ''); for (const [h, v] of Object.entries(cells)) r[col(h)] = v; return r; };
  const ROWS = [
    HEAD,
    rowOf({ STATUS: 'GOAT DROP!!' }),                                                                          // a drop label: no UID
    rowOf({ STATUS: 'PACKAGING', STRAIN: 'MADE UP KUSH', 'PCKG DATE': '11/18/26', 'METRC UID': UID(1), 'TOTAL UNITS': '1,200' }),
    rowOf({ STATUS: 'READY FOR PICKUP', STRAIN: 'TEST BERRY', 'PCKG DATE': '11/2/26', 'METRC UID': UID(2), 'TOTAL UNITS': '400',
      'BUDTENDER UNITS': '10', 'NABIS P/U DATE': '11/20/2026', CASES: '25' }),
    rowOf({ STATUS: 'WAITING FOR TESTING', STRAIN: 'TWIN ONE', 'METRC UID': UID(3) }),
    rowOf({ STATUS: 'WAITING FOR TESTING', STRAIN: 'TWIN TWO', 'METRC UID': ' ' + UID(3).toLowerCase() }),   // the same UID twice
    rowOf({ STATUS: 'NO UID STATUS', STRAIN: 'PLACEHOLDER' }),                                                  // not a batch
    rowOf({ STATUS: 'GRINDING FLOWER', STRAIN: 'WORDY', 'PCKG DATE': 'TBD', 'METRC UID': UID(4) }),
  ];
  const csv = rows => rows.map(r => r.map(v => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v).join(',')).join('\n');
  const g = PIPE.parseCSV(csv(ROWS));
  const NOW = Date.UTC(2026, 10, 13, 20);
  const B = (uid, values, grid = g) => EDIT.batch(grid, { uid, values, now: NOW });
  const no = (res, re, why) => { assert.equal(res.ok, false, why); assert.match(res.message, re, `${why}: ${res.message}`); return res; };

  // typable Status (Gianni's rule: every dropdown is typable; only a listed value is ever used)
  {
    const L = ['AWAITING PKG/LABELING', 'GRINDING FLOWER', 'PACKAGING', 'WAITING FOR PRODUCT', 'WAITING FOR TESTING'];
    const P = t => { const m = EDIT.pickFrom(L, t); return [m.value, m.n, m.exact]; };
    assert.deepEqual(P('packaging'), ['PACKAGING', 1, true], 'exact, any case');
    assert.deepEqual(P('  waiting   for  testing '), ['WAITING FOR TESTING', 1, true], 'exact, any spacing');
    assert.deepEqual(P('grind'), ['GRINDING FLOWER', 1, false], 'the one entry that contains it');
    assert.deepEqual(P('waiting'), [null, 3, false], 'three contain it (AWAITING too): nothing picked');
    assert.deepEqual(P('pkg/lab'), ['AWAITING PKG/LABELING', 1, false]);
    assert.deepEqual(P('done'), [null, 0, false], 'not in the list: nothing picked');
    assert.deepEqual(P('  '), [null, 0, false]);
    assert.ok(!/<select id="ed-status"/.test(html) && /<input id="ed-status"[^>]*list="ed-status-list"/.test(html), 'the batch Status is a typable box, not a plain select');
    assert.ok(/if \(o\.kind === 'batch' && o\.statusTyped != null\)[\s\S]{0,200}if \(bad\) \{ edPreview\(\); return; \}/.test(html), 'a typed status that names no listed one stops the save');
  }
  // the page's other pick-lists are typable too: Line to copy, Who / Add someone, and the Admin page's two scope boxes
  {
    assert.ok(!/<select\b/.test(html), 'no plain select is left on the page');
    for (const id of ['ed-src', 'ed-who', 'ed-add']) assert.ok(new RegExp(`ED_PICKS = \\[[^\\]]*'${id}'`).test(html), `${id} is a typable picker`);
    assert.ok(/<input id="ed-src" data-f="src" list="ed-src-list"/.test(html) && /<datalist id="ed-src-list">/.test(html), 'Line to copy is a text box with suggestions');
    assert.ok(/<input id="\$\{id\}" data-f="add" list="\$\{id\}-list"/.test(html) && /edWhoPickHTML\(o, 'ed-who', more\)/.test(html) && /edWhoPickHTML\(o, 'ed-add', more\)/.test(html),
      'Who / Add someone are text boxes with suggestions');
    // Enter in a picker picks (or says why it can't), never saves the card; leaving the box settles it
    assert.ok(/if \(e\.key === 'Enter' && !e\.isComposing && ED_PICKS\.includes\(e\.target\.id\)\) \{ e\.preventDefault\(\);[^\n]*edPickSettle\(o, e\.target, true\); return; \}/.test(html), 'Enter in a picker never saves');
    const keydown = html.split("el.addEventListener('keydown', e => {")[1].split('});')[0];
    assert.ok(keydown.indexOf('ED_PICKS') < keydown.indexOf('edSave()'), 'the picker check comes before the save on Enter');
    assert.ok(/ED_PICKS\.includes\(e\.target\.id\)\) \{ if \(o\.pickTyped\) edPickSettle\(o, e\.target, false\); return; \}/.test(html), 'leaving a picker settles it');
    // plain typing only hints; a suggestion picked from the list is used at once
    assert.ok(/const typing = !!\(e && e\.inputType && e\.inputType !== 'insertReplacementText'\);/.test(html) && /if \(m\.exact && !typing\) \{ edPickUse\(/.test(html),
      'typing a name that starts a longer one never picks the shorter one on the way');
    // a box left by pressing a button in the card redraws after that click, so the press still lands; a Save pressed
    // straight from a box only shows what was picked
    assert.ok(/el\.addEventListener\('pointerdown', \(\) => \{ ED_PRESS\.down = true; \}, true\);/.test(html) && /function edDrawSoon\(\) \{ if \(ED_PRESS\.down\) ED_PRESS\.draw = true; else edDraw\(\); \}/.test(html),
      'a picker settled by a press redraws after the click');
    assert.ok(/async function edSave\(\) \{\s*const o = ED\.open;\s*if \(!o \|\| o\.phase !== 'edit' \|\| o\.busy\) return;\s*\/\/[^\n]*\n\s*if \(ED_PRESS\.draw\) \{ ED_PRESS\.draw = false;[^\n]*edDraw\(\); return; \}/.test(html),
      'Save pressed straight from a picker box saves nothing unseen');
    // the list entries are unique strings, so each suggestion names one line
    const kSrc = html.match(/function edPickKeys\(labels\) \{[\s\S]*?\n\}/)[0];
    const edPickKeys = new Function(`${kSrc}; return edPickKeys;`)();
    assert.deepEqual(edPickKeys(['Mon Nov 16 · A', 'Mon Nov 16 · B', 'Mon Nov 16 · A', 'Mon Nov 16 · A']),
      ['Mon Nov 16 · A', 'Mon Nov 16 · B', 'Mon Nov 16 · A (2)', 'Mon Nov 16 · A (3)']);
    // the Admin scope boxes: the one scope the words name, else refused and the last good scope stays
    assert.ok(!/<select data-ad-in/.test(html) && /data-ad-in="\$\{k\}Text" list="ad-scopes"/.test(html) && /<datalist id="ad-scopes">/.test(html), 'Admin scopes are typable');
    const aSrc = html.match(/function adScopeOf\(k\) \{[\s\S]*?\n\}/)[0];
    const AD = { draft: { scope: 'plan', scopeText: null } }, adScopeOf = new Function('AD', 'ADMIN', 'EDIT', `${aSrc}; return adScopeOf;`)(AD, ADMIN, EDIT);
    const S1 = t => { AD.draft.scope = 'plan'; AD.draft.scopeText = t; const r = adScopeOf('scope'); return [r.scope || null, r.error || '', AD.draft.scope, AD.draft.scopeText]; };
    assert.deepEqual(S1(null), ['plan', '', 'plan', null], 'nothing typed: the scope picked stays');
    assert.deepEqual(S1('supplies'), ['supply', '', 'supply', null], 'exact, any case');
    assert.deepEqual(S1(' plan AND '), ['all', '', 'all', null], 'the one choice that contains it');
    const amb = S1('plan'); assert.equal(amb[0], null); assert.match(amb[1], /"plan" matches more than one choice/); assert.equal(amb[2], 'plan'); assert.equal(amb[3], null, 'the box goes back');
    const none = S1('everything'); assert.match(none[1], /"everything" isn't one of the choices\. Pick The plan, Supplies or Plan and supplies; nothing was saved\./);
    assert.match(S1('  ')[1], /^Pick what they can change/, 'an emptied box is refused, not saved as the old scope');
    assert.ok(/function adminAdd\(\) \{[\s\S]{0,300}sc = adScopeOf\('scope'\)[\s\S]{0,200}if \(sc\.error\) return say/.test(html), 'Add refuses a scope box that names no choice');
    assert.ok(/function adminSaveEditor\(em\) \{[\s\S]{0,200}const sc = adScopeOf\('editScope'\);\s*if \(sc\.error\)/.test(html), 'Save refuses a scope box that names no choice');
    assert.ok(/AD\.draft\.editScope = ed\.scope; AD\.draft\.editScopeText = null;/.test(html), "Change starts from the person's scope, not text left from another row");
  }
  assert.deepEqual(EDIT.batchStatuses(g), ['GRINDING FLOWER', 'PACKAGING', 'READY FOR PICKUP', 'WAITING FOR TESTING'],
    'the status picker lists the spellings batches use (not a row with no METRC UID)');
  const at2 = EDIT.batchAt(g, UID(2));
  assert.ok(at2.ok && at2.r === 3 && at2.cells.pack.text === '11/2/26' && at2.cells.nabis.text === '11/20/2026' && at2.cells.units.c === col('TOTAL UNITS'));
  assert.equal(EDIT.batchDay('11/18/26'), '2026-11-18'); assert.equal(EDIT.batchDay('11/20/2026'), '2026-11-20');
  assert.equal(EDIT.batchDay('2/30/26'), null); assert.equal(EDIT.batchDay('TBD'), null);
  assert.equal(EDIT.batchA1(2, 23), 'X3'); assert.equal(EDIT.batchA1(0, 26), 'AA1');
  assert.equal(EDIT.batchMaxDay(NOW), '2027-12-18', '400 days after today (UTC)');

  // the card's values as the sheet shows them: nothing is sent
  no(B(UID(2), { status: 'READY FOR PICKUP', pack: '2026-11-02', nabis: '2026-11-20', units: '400', bud: '10' }), /^Nothing to change/, 'every field as the sheet has it');
  no(B(UID(1), { units: '1200', pack: '2026-11-18', nabis: '', bud: '' }), /^Nothing to change/, '"1,200" is 1200, 11/18/26 is Nov 18, blanks stay blank');
  no(B(UID(1), {}), /^Nothing to change/, 'no field touched');

  // three fields changed, two left alone: one op each, in the card's order, found by UID and header
  const b1 = B(UID(1), { status: 'READY FOR PICKUP', pack: '2026-11-18', nabis: '2026-11-25', units: '1,300', bud: '' });
  assert.ok(b1.ok, b1.message);
  const T = 'BATCH LABEL SHEET';
  assert.deepEqual(b1.ops, [
    { tab: T, r: 2, c: col('STATUS'), expect: 'PACKAGING', text: 'READY FOR PICKUP', find: { uid: UID(1), header: 'STATUS' }, number: false, date: false },
    { tab: T, r: 2, c: col('NABIS P/U DATE'), expect: '', text: '2026-11-25', find: { uid: UID(1), header: 'NABIS P/U DATE' }, number: false, date: true },
    { tab: T, r: 2, c: col('TOTAL UNITS'), expect: '1,200', text: '1300', find: { uid: UID(1), header: 'TOTAL UNITS' }, number: true, date: false },
  ], 'status as text, the date flagged, the count flagged and written plain; expect is the shown text');
  assert.deepEqual(b1.cells.map(x => [x.a1, x.label, x.before, x.after]),
    [['A3', 'Status', 'PACKAGING', 'READY FOR PICKUP'], ['X3', 'Nabis pickup date', '', '11/25/2026'], ['Q3', 'Total units', '1,200', '1,300']]);
  assert.match(b1.intent, /MADE UP KUSH \(METRC UID 1A4\d+\): Status PACKAGING to READY FOR PICKUP; Nabis pickup date blank to 11\/25\/2026; Total units 1,200 to 1,300/);
  assert.equal(R.checkOps(b1.ops, NOW), null, 'the save program accepts the shape of every op');
  assert.equal(R.checkOps([b1.ops[1]], NOW + 0), null);
  const dPack = B(UID(2), { pack: '2026-11-03' });
  assert.deepEqual([dPack.ops[0].expect, dPack.ops[0].text, dPack.ops[0].date, dPack.ops[0].number], ['11/2/26', '2026-11-03', true, false], 'a date keeps the shown text as expect');
  const bud = B(UID(2), { bud: '0' });
  assert.deepEqual([bud.ops[0].expect, bud.ops[0].text, bud.ops[0].number, bud.ops[0].find.header], ['10', '0', true, 'BUDTENDER UNITS'], 'zero is a count');
  assert.equal(R.checkOps([...dPack.ops, ...bud.ops], NOW), null);

  // rows inserted above the batch: the same UID and header, the new row number, the same expect
  const moved = PIPE.parseCSV(csv([HEAD, ...Array.from({ length: 12 }, () => rowOf({ STATUS: 'DEC DROP 9' })), ...ROWS.slice(1)]));
  const b1m = B(UID(1), { status: 'READY FOR PICKUP', nabis: '2026-11-25', units: '1300' }, moved);
  assert.deepEqual(b1m.ops.map(o => [o.r, o.c, o.expect, o.text, o.find]), b1.ops.map(o => [o.r + 12, o.c, o.expect, o.text, o.find]), '12 rows inserted above');

  // refusals, in the page before anything is sent
  no(B(UID(3), { status: 'PACKAGING' }), /on 2 rows of the BATCH LABEL SHEET \(rows 5, 6\)/, 'a UID on two rows (case and spaces ignored, as the program does)');
  no(B(UID(9), { status: 'PACKAGING' }), /isn't on the BATCH LABEL SHEET tab any more/, 'a UID on no row');
  no(B('', { status: 'PACKAGING' }), /no METRC UID/, 'a row with no UID');
  const twinHead = PIPE.parseCSV(csv([HEAD.map(h => h === 'CROSS' ? 'METRC UID' : h), ...ROWS.slice(1)]));
  no(B(UID(1), { status: 'PACKAGING' }, twinHead), /header row changed/, 'METRC UID twice in the header row');
  const noNabis = PIPE.parseCSV(csv([HEAD.map(h => h === 'NABIS P/U DATE' ? 'NABIS' : h), ...ROWS.slice(1)]));
  assert.equal(EDIT.batchAt(noNabis, UID(1)).cells.nabis, null, 'a missing column is no field');
  assert.equal(no(B(UID(1), { nabis: '2026-11-25' }, noNabis), /no NABIS P\/U DATE column/, 'its column renamed').field, 'nabis');
  assert.equal(no(B(UID(1), { units: '' }), /cannot empty Total units/, 'emptying a count').field, 'units');
  no(B(UID(2), { nabis: '' }), /cannot empty a date on the BATCH LABEL SHEET \(Nabis pickup date\)/, 'emptying a date');
  no(B(UID(1), { units: '12.5' }), /whole number of 0 or more/, 'a part unit');
  no(B(UID(1), { units: '-4' }), /whole number of 0 or more/, 'a negative count');
  no(B(UID(1), { pack: '2206-10-02' }), /real day, from January 1, 2024/, 'the year typo');
  no(B(UID(1), { pack: '2027-12-19' }), /real day/, 'more than 400 days out');
  no(B(UID(1), { pack: '2023-12-31' }), /real day/, 'before 2024');
  no(B(UID(1), { pack: '2026-02-30' }), /real day/, 'not a day');
  assert.ok(B(UID(1), { pack: '2027-12-18' }).ok, 'the last day the program takes');
  no(B(UID(1), { status: 'NEW STATUS' }), /not used on any other batch/, 'a status the sheet does not use');
  no(B(UID(1), { status: 'NO UID STATUS' }), /not used on any other batch/, 'a status only a row with no UID uses');
  no(B(UID(1), { status: '' }), /Pick a status/, 'an empty status');
  // words in a date cell: left alone unless a day is picked, and then sent with the words as expect
  no(B(UID(4), { pack: '' }), /^Nothing to change/, 'words in a date cell, date box left empty');
  const wordy = B(UID(4), { pack: '2026-12-01' });
  assert.deepEqual([wordy.ops[0].expect, wordy.ops[0].text], ['TBD', '2026-12-01']);
  // a dry run: "dry" in the query or in the hash (typed at the end of the page's own address, which always ends in a hash)
  assert.ok(EDIT.batchDry('?beta&dry', ''), 'pipeline.html?beta&dry');
  assert.ok(EDIT.batchDry('?beta', '#view=batches&dry'), '&dry typed after the hash the page writes');
  assert.ok(EDIT.batchDry('?beta&wb=x', '#dry'), 'dry alone in the hash');
  assert.ok(!EDIT.batchDry('?beta', '#view=batches&q=dry'), 'the word dry in a search is not a dry run');
  assert.ok(!EDIT.batchDry('?beta', '#view=batches'), 'no dry');
  assert.ok(!EDIT.batchDry('', ''), 'nothing');
  // both places the page rewrites its hash keep a dry run that came in the hash; the card names the exact address
  const hashWriters = html.match(/history\.replaceState\(null, '', h\)/g) || [];
  assert.equal(hashWriters.length, 2, 'the page rewrites its hash in two places (syncHash and render)');
  assert.equal((html.match(/\$\{edDryTail\(\)\}`;\n\s+if \((S\.view === 'week' && )?location\.hash !== h\) history\.replaceState/g) || []).length, 2,
    'syncHash and render both end the hash with edDryTail(), so a redraw never drops a dry run');
  assert.ok(html.includes("let ED_DRY = EDIT.batchDry(location.search, location.hash);"), 'the dry flag reads the query and the hash');
  assert.ok(html.includes("window.addEventListener('hashchange'") && !/ED_DRY = false/.test(html), '&dry typed in the hash turns a dry run on, and nothing turns it off without a reload');
  assert.ok(!/add &dry to the address/.test(html) && html.includes('pipeline.html?beta&dry'), 'the tab-off note names the exact dry address');
  // a dry run never says it is saving
  assert.ok(html.includes("o.kind === 'batch' && ED_DRY ? 'Checking the change against the sheet (nothing is written)...' : ED_SAY.saving"), 'a dry run says Checking, not Saving');
  assert.ok(html.includes("before ${ED_DRY ? 'checking' : 'saving'}..."), 'the re-read before a dry run says checking');
  // a batch card whose draft fails after the busy re-read is drawn again (its fields, Cancel and × were drawn off), and a
  // draft that can't be sent never starts the re-read
  const saveSrc = html.slice(html.indexOf('async function edSave() {'), html.indexOf('\n}\n', html.indexOf('async function edSave() {')));
  assert.ok(saveSrc.includes("if (!b.ok) { if (o.kind === 'batch') edDraw(); else edPreview(); return; }"), 'a batch draft refused after the re-read redraws the card');
  assert.ok(saveSrc.indexOf("const b0 = edBuild(o); if (!b0.ok)") >= 0 && saveSrc.indexOf("const b0 = edBuild(o)") < saveSrc.indexOf('await edBatReread(o)'),
    'a batch draft is built before the re-read, so a bad draft never draws the card busy');
  // a hit's Done card lists only the hit box, not the planned cells (same address, the batch's own old value)
  assert.ok(html.includes("if (!(o.kind === 'batch' && d.hit)) body += edCellsHTML(d.cells, !d.wrote);"), 'no planned-cell list under a hit');
  // after a save, each chase re-reads only while a save waits on its own tabs: a waiting batch save never keeps a supply
  // chase going (or the other way round); plan and supply chases behave as before when no batch save waits
  assert.deepEqual(['DISTRO PIPELINE', 'DISTRO SUPPLY', 'ACCESSORY SUPPLY', 'BATCH LABEL SHEET'].map(t => ['plan', 'supply', 'batch'].map(sc => +EDIT.chases(sc, t))),
    [[1, 0, 0], [0, 1, 0], [0, 1, 0], [0, 0, 1]], 'which waiting saves each chase reads for');
  {
    const m = html.match(/function edPend\(o, ops, cells\) \{[\s\S]*?\n\}\n/);
    assert.ok(m, 'edPend is in the page');
    const run = (pending, o) => {
      const ED = { pending: pending.slice(), chase: [] }, timers = [], calls = [];
      const env = { ED, EDIT, TAB: 'DISTRO PIPELINE', edDecorate: () => {}, edReread: sc => calls.push(sc), Date: { now: () => 0 },
        setTimeout: (f, ms) => { timers.push(f); return timers.length; }, clearTimeout: () => {} };
      const edPend = new Function(...Object.keys(env), `return (${m[0].replace(/^function edPend/, 'function')});`)(...Object.values(env));
      edPend(o, [{}], [{ r: 5, c: 3, after: '10' }]);
      ED.pending = ED.pending.filter(p => p.tab !== o.tab);   // the save shows on the first read
      timers.forEach(f => f());
      return calls.length;
    };
    const batchWaits = [{ tab: 'BATCH LABEL SHEET', until: 1e9, cells: [] }], supplyWaits = [{ tab: 'DISTRO SUPPLY', until: 1e9, cells: [] }];
    assert.equal(run([], { scope: 'supply', tab: 'DISTRO SUPPLY' }), 0, 'a supply chase stops once its save shows');
    assert.equal(run(batchWaits, { scope: 'supply', tab: 'DISTRO SUPPLY' }), 0, 'a waiting batch save does not keep a supply chase reading');
    assert.equal(run(supplyWaits, { scope: 'batch', tab: 'BATCH LABEL SHEET' }), 0, 'a waiting supply save does not keep a batch chase reading');
    assert.equal(run(supplyWaits, { scope: 'supply', tab: 'ACCESSORY SUPPLY' }), 7, 'a waiting save on the other supply tab still does (as before)');
    assert.equal(run(batchWaits, { scope: 'plan', tab: 'DISTRO PIPELINE' }), 0, 'a plan chase never read for a batch save');
  }
  console.log('editing a batch: ops found by METRC UID and header, expect from the shown text, only changed fields, date and count flags, accepted by the save program; twin, missing, empty and bad values refused on the page');
}

// the Batches view's steps are clickable (Gianni, 2026-11-13): each step's card, which steps take a new date, and the
// Production schedule day a card links to (BATCH STEP MODEL), on made-up rows
{
  const T = '2026-11-13', SCHED = { first: '2026-09-07', last: '2027-01-03' };
  // which steps can be changed from the app: Pack/Roll (PCKG DATE) and Pickup (NABIS P/U DATE), on a batch the person may edit
  const ed = { canEdit: true, product: 'flower' };
  assert.deepEqual(['Harvest', 'Trim', 'Test', 'COA', 'Pack', 'Roll', 'Pickup'].map(l => BSTEP.editField(l, ed)), [null, null, null, null, 'pack', 'pack', 'nabis']);
  assert.deepEqual(['Pack', 'Pickup'].map(l => BSTEP.editField(l, { canEdit: false, product: 'flower' })), [null, null], 'no rights, no date box');
  assert.deepEqual(['Roll', 'Pickup'].map(l => BSTEP.editField(l, { canEdit: true, product: 'preroll' })), ['pack', 'nabis']);
  assert.deepEqual(['Test', 'COA', 'Trim'].map(l => BSTEP.editField(l, { canEdit: true, product: 'vape' })).concat(BSTEP.editField('Pack', { canEdit: true, product: 'planned' })), [null, null, null, null],
    'vapes and planned trims have no sheet row to change');
  assert.deepEqual(Object.values(BSTEP.FIELD).map(k => EDIT.BATCH_FIELDS.find(f => f.key === k).header), ['PCKG DATE', 'PCKG DATE', 'NABIS P/U DATE'], 'the fields are the batch card\'s own');
  // the Production schedule day: inside the sheet's weeks, else why not
  assert.deepEqual(BSTEP.schedTarget('2026-11-20', SCHED.first, SCHED.last, T), { date: '2026-11-20', ok: true });
  assert.deepEqual(BSTEP.schedTarget('2026-09-07', SCHED.first, SCHED.last, T), { date: '2026-09-07', ok: true }, 'the first day counts');
  assert.match(BSTEP.schedTarget('2026-08-01', SCHED.first, SCHED.last, T).why, /^Aug 1 is before the first week on the Production schedule \(Sep 7\)\.$/);
  assert.match(BSTEP.schedTarget('2027-02-01', SCHED.first, SCHED.last, T).why, /^Feb 1, 2027 is after the last week/);
  assert.equal(BSTEP.schedTarget('2026-11-20', undefined, undefined, T).ok, false, 'no weeks loaded yet');
  assert.equal(BSTEP.schedTarget('', SCHED.first, SCHED.last, T), null, 'no day, no link');
  assert.equal(BSTEP.orderOf('2611EXL9740.38868'), '2611EXL9740');
  assert.equal(BSTEP.orderOf('1A406030005660A000006050'), '', 'a Metrc tag is not a lab sample');
  const card = (label, f) => BSTEP.card(label, f, T, SCHED);
  const lines = c => Object.fromEntries(c.lines);
  const acts = c => c.acts.map(a => a.kind === 'sched' ? 'sched ' + a.date : a.kind === 'mail' ? 'mail ' + a.msg : a.kind === 'url' ? 'url ' + a.href : 'off');
  const flower = { product: 'flower', strain: 'Black Light', code: 'F1-BL-101026-O', uid: '1A40X', room: 'F1', site: 'Olympic', siteTitle: 'Rio Verde', harvest: '2026-10-10', report: null,
    trim: { start: '2026-10-13', end: '2026-10-15', tab: 'OLY F1 10-13', room: '1', lb: 14.33, from: '' }, trimWhy: null,
    test: { date: '2026-10-28', src: 'sheet', sample: '2610EXL9180.36297', planned: null },
    mail: { msg: 'm1', ids: ['2610EXL9180.36297'], exact: true, order: '2610EXL9180' },
    coa: { date: '2026-11-03', src: 'sheet', url: 'https://example.invalid/coa', urlText: 'COA', labUrl: 'https://app.confidentlims.com/samples/x', result: 'Pass', thc: 25.9 },
    pack: '2026-11-20', pickup: null, finished: false, canEdit: true };
  // Harvest: the day, room and site, the trim sheet pounds; with no Metrc read (not signed in) it says so and offers no report
  let c = card('Harvest', flower);
  assert.deepEqual(lines(c), { Harvested: 'Oct 10', Room: 'F1', Site: 'Olympic (Rio Verde)', 'Trim sheet': '14.3 lb (bigs + littles)' });
  assert.ok(c.notes.some(n => /Metrc harvest isn't read here/.test(n.text)) && acts(c).join() === 'sched 2026-10-10' && !c.sections.length, 'no made-up Metrc data');
  // with the Metrc harvest (HARV.report): its sections, then Print / Save as PDF before the schedule link
  const rep1 = { state: 'ok', print: true, notes: [{ text: 'From Metrc, read Nov 13.', tone: 'quiet' }], sections: [{ name: 'F1-2513-10102026', lines: [['Plants', '88']], notes: [], alts: [], sibs: [] }] };
  c = card('Harvest', Object.assign({}, flower, { report: rep1 }));
  assert.deepEqual(c.acts.map(a => a.kind), ['print', 'sched'], 'the report is the Harvest step\'s click-through');
  assert.equal(c.acts[0].text, 'Print / Save as PDF');
  assert.deepEqual(c.sections, rep1.sections); assert.ok(c.notes.some(n => n.text === 'From Metrc, read Nov 13.'));
  c = card('Harvest', Object.assign({}, flower, { report: { state: 'loading', notes: [{ text: 'Reading the Metrc harvest...', tone: 'quiet' }] } }));
  assert.deepEqual(acts(c), ['sched 2026-10-10'], 'no report while the harvests are read');
  assert.ok(c.notes.some(n => /Reading the Metrc harvest/.test(n.text)));
  // Trim: the days, the trim sheet tab and room, the pounds, the schedule link
  c = card('Trim', flower);
  assert.deepEqual(lines(c), { Trimmed: 'Oct 13–15', 'Trim sheet': 'tab OLY F1 10-13, room 1', Pounds: '14.3 lb of Black Light (bigs + littles)' });
  assert.deepEqual(acts(c), ['sched 2026-10-13']);
  // a pre-roll: rolled from flower batch X, with the flower's room and site
  const pre = Object.assign({}, flower, { product: 'preroll', strain: 'Nebula', code: 'N-92826-1', room: 'F2', site: 'Olympic', fromCode: 'F2-N-92826-O', harvest: '2026-09-28',
    trim: { start: '2026-10-01', end: '2026-10-01', tab: 'OLY F2 10-1', room: '2', lb: 30, from: 'F2-N-92826-O' }, pack: '2026-11-18', pickup: null });
  assert.equal(lines(card('Trim', pre))['Rolled from'], 'flower batch F2-N-92826-O');
  assert.equal(lines(card('Trim', pre)).Trimmed, 'Oct 1');
  assert.ok(card('Harvest', pre).notes.some(n => /flower batch F2-N-92826-O's/.test(n.text)), 'the room and site are the flower batch\'s');
  // no trim found: the card says why, never a guess
  const why = w => card('Trim', Object.assign({}, pre, { trim: null, trimWhy: w })).notes[0].text;
  assert.match(why({ why: 'no-flower' }), /names no room or site.*The Batch Label Sheet has none/);
  assert.match(why({ why: 'many-flower', codes: ['F2-N-92826-O', 'F3-N-92826-S'] }), /has 2 flower batches of Nebula harvested Sep 28 \(F2-N-92826-O, F3-N-92826-S\)/);
  assert.match(why({ why: 'flower-untrimmed', from: 'F2-N-92826-O' }), /^Rolled from flower batch F2-N-92826-O, but no trim sheet lists Nebula/);
  assert.match(why({ why: 'loading' }), /trim sheets aren't loaded/);
  assert.match(card('Trim', Object.assign({}, flower, { trim: null, trimWhy: { why: 'no-sheet' } })).notes[0].text, /^No trim sheet lists Black Light at Olympic, room F1 within 45 days of the harvest \(Oct 10\)/);
  assert.deepEqual(card('Trim', Object.assign({}, flower, { trim: null, trimWhy: { why: 'no-sheet' } })).acts, [], 'no day, no schedule link');
  // Test: when it went out and from where, the lab's order e-mail and the order on Confident LIMS
  c = card('Test', flower);
  assert.deepEqual(lines(c), { 'Sample collected': 'Oct 28', From: 'TEST DATE on the Batch Label Sheet', 'Lab sample': '2610EXL9180.36297' });
  assert.deepEqual(acts(c), ['mail m1', 'url https://app.confidentlims.com/order/2610EXL9180?lab=excelbis-labs', 'sched 2026-10-28']);
  c = card('Test', Object.assign({}, flower, { mail: null, test: { date: '2026-11-12', src: 'sent', sample: '2611EXL9740.38868' } }));
  assert.equal(lines(c)['Sent to the lab'], 'Nov 12'); assert.match(lines(c).From, /Metrc lab manifest/);
  assert.deepEqual(acts(c), ['url https://app.confidentlims.com/order/2611EXL9740?lab=excelbis-labs', 'sched 2026-11-12'], 'no e-mail yet: the order from the sample number');
  c = card('Test', Object.assign({}, flower, { mail: null, test: { date: null, src: '', sample: '', planned: { date: '2026-11-19', tbd: true, drop: 'Dec drop 2' } } }));
  assert.deepEqual(lines(c), { Planned: 'Nov 19 (TBD)' });
  assert.match(c.notes[0].text, /^Planned on the pipeline sheet for Dec drop 2\. Nothing has gone to the lab yet\.$/);
  assert.deepEqual(acts(c), ['sched 2026-11-19']);
  // a TEST DATE typed ahead on the sheet is planned, as its dashed step is, never "collected"
  c = card('Test', Object.assign({}, flower, { mail: null, test: { date: '2026-11-18', src: 'sheet', sample: '', planned: null } }));
  assert.deepEqual(lines(c), { Planned: 'Nov 18', From: 'TEST DATE on the Batch Label Sheet (a day still to come)' }, 'a future TEST DATE is not a collected sample');
  assert.ok(c.notes.some(n => n.text === 'Nothing has gone to the lab yet.') && !('Sample collected' in lines(c)));
  assert.deepEqual(acts(c), ['sched 2026-11-18']);
  // the Confident order: the batch's own sample number names it for certain; an e-mail matched only by strain never overrides it
  const guessMail = { msg: 'm9', ids: ['2611EXL9812.40001'], exact: false, order: '2611EXL9812' };
  c = card('Test', Object.assign({}, flower, { mail: guessMail, test: { date: '2026-11-10', src: 'sent', sample: '2611EXL9740.38868' } }));
  assert.deepEqual(acts(c), ['mail m9', 'url https://app.confidentlims.com/order/2611EXL9740?lab=excelbis-labs', 'sched 2026-11-10'], 'the sample number wins over a strain-matched e-mail');
  assert.equal(c.acts.find(a => a.kind === 'url').hint, 'needs a Confident login');
  c = card('Test', Object.assign({}, flower, { mail: guessMail, test: { date: '2026-11-10', src: 'sent', sample: '' } }));
  assert.deepEqual(acts(c), ['mail m9', 'url https://app.confidentlims.com/order/2611EXL9812?lab=excelbis-labs', 'sched 2026-11-10'], 'no sample number: the matched e-mail\'s order');
  assert.match(c.acts.find(a => a.kind === 'url').hint, /^matched by strain/, 'a strain-matched order says so');
  // a drawn row's key: its sheet row, so one UID typed on two rows gives two cards, and a key taken twice gets #2
  const taken = new Set(), take = (row, uid) => { const k = BSTEP.rowKey(row, uid, x => taken.has(x)); taken.add(k); return k; };
  assert.deepEqual([take(40, '1A40X'), take(61, '1A40X'), take(61, '1A40X'), take(7, '')], ['s:40:1A40X', 's:61:1A40X', 's:61:1A40X#2', 's:7'],
    'two rows with one Metrc UID never share a step card');
  assert.ok(html.includes('const btRowKey = r => BSTEP.rowKey(r.sheet_row,'), 'the page keys each row by BSTEP.rowKey');
  // COA: the day, pass or fail, THC, the COA itself (the sheet's link first, else the lab's results)
  c = card('COA', flower);
  assert.deepEqual(lines(c), { Results: 'Nov 3', From: 'COA RETURN DATE on the Batch Label Sheet', Result: 'Passed', THC: "25.9% (the sheet's label figure)" });
  assert.deepEqual(acts(c), ['url https://example.invalid/coa']);
  c = card('COA', Object.assign({}, flower, { coa: { date: '2026-11-03', src: 'lab', url: '', labUrl: 'https://app.confidentlims.com/samples/x', result: 'Fail', thc: null, thcLabel: 27.5, totalThc: 25 } }));
  assert.equal(c.fail, true); assert.equal(lines(c).Result, 'Failed'); assert.equal(lines(c).THC, '27.5% label (Total THC 25.0% x 1.10, from the COA)');
  assert.deepEqual(acts(c), ['url https://app.confidentlims.com/samples/x']);
  c = card('COA', Object.assign({}, flower, { coa: { expected: { date: '2026-11-18', late: 0, text: 'Results expected about Nov 18.' } } }));
  assert.deepEqual([lines(c).Expected, c.notes[0].text], ['≈ Nov 18', 'Results expected about Nov 18.'], 'an expected COA says when and why');
  assert.equal(lines(card('COA', Object.assign({}, flower, { coa: { expected: { date: '2026-11-10', late: 3, text: 'x' } } }))).Late, '3 days past the usual results day');
  assert.equal(lines(card('COA', Object.assign({}, flower, { coa: { ifTested: { date: '2026-11-19', back: '2026-11-25', text: 'If the sample goes...' } } }))).Expected, '≈ Nov 25 if tested Nov 19');
  assert.ok(card('COA', Object.assign({}, flower, { coa: {} })).notes.some(n => n.text === 'No results yet.'));
  // Pack / Roll and Pickup: the day, planned or done, the schedule link, and the date box where it can be changed
  c = card('Pack', flower);
  assert.deepEqual(lines(c), { Packaged: 'Nov 20', State: 'Planned: a day still to come on the sheet' });
  assert.deepEqual(acts(c), ['sched 2026-11-20']);
  assert.deepEqual(c.edit, { field: 'pack', header: 'PCKG DATE', value: '2026-11-20' });
  c = card('Roll', pre);
  assert.deepEqual([lines(c).Rolled, c.edit.field], ['Nov 18', 'pack']);
  c = card('Pickup', Object.assign({}, flower, { pickup: '2026-11-04', finished: true }));
  assert.deepEqual(lines(c), { Pickup: 'Nov 4', State: 'Done' });
  assert.deepEqual(c.edit, { field: 'nabis', header: 'NABIS P/U DATE', value: '2026-11-04' });
  c = card('Pickup', flower);
  assert.match(c.notes[0].text, /No Nabis pickup day \(NABIS P\/U DATE\)/); assert.deepEqual(c.edit, { field: 'nabis', header: 'NABIS P/U DATE', value: '' }, 'an empty pickup can be set');
  assert.equal(card('Pack', Object.assign({}, flower, { canEdit: false })).edit, null, 'no date box without the right to edit');
  // vapes: Test and COA from the COA e-mail, Total THC not the label figure, no date box
  const vape = { product: 'vape', strain: 'Potion', code: 'P11526-AIO', uid: '1A40V', test: { date: '2026-11-10', src: 'vape', sample: '2611EXL9800.1' }, mail: null,
    coa: { date: '2026-11-13', src: 'lab', labUrl: 'https://app.confidentlims.com/samples/v', result: 'Pass', totalThc: 77.5 } };
  assert.deepEqual(lines(card('Test', vape)), { 'Sample collected': 'Nov 10', From: "the COA's Collected day", 'Lab sample': '2611EXL9800.1' });
  assert.deepEqual(lines(card('COA', vape)), { Results: 'Nov 13', From: 'the Excelbis COA e-mail', Result: 'Passed', 'Total THC': '77.5%' }, 'vapes never get a sheet row');
  c = card('Test', Object.assign({}, vape, { test: { date: null, src: '', sample: '2611EXL9800.1', received: '2026-11-11' } }));
  assert.deepEqual(lines(c), { 'At the lab': 'Nov 11', 'Lab sample': '2611EXL9800.1' });
  assert.equal(c.notes[0].text, 'The COA e-mail gives no day the sample was collected.', 'a vape with no collected day never blames the sheet');
  assert.ok(!JSON.stringify([card('Test', vape), card('COA', vape), c]).includes('sheet'), 'no vape card mentions the sheet');
  assert.deepEqual(acts(card('COA', vape)), ['url https://app.confidentlims.com/samples/v']);
  assert.equal(card('COA', vape).edit, null);
  // a trim planned on the pipeline sheet: its days, room, crew, estimate and schedule link; the later steps say they come after
  const plan = { product: 'planned', strain: 'Kingtide', plan: { start: '2026-11-27', end: '2026-11-29', now: false, room: 'B', site: '15th (Imperial)', crew: 'Nouri', lights: '35', lb: 41.6 } };
  c = card('Trim', plan);
  assert.deepEqual(lines(c), { Planned: 'Nov 27–29', Room: 'B', Site: '15th (Imperial)', Crew: 'Nouri', Lights: '35', Estimate: "≈ 42 lb, from the site's recent trims" });
  assert.deepEqual(acts(c), ['sched 2026-11-27']);
  assert.match(card('Pack', plan).notes[0].text, /Comes after the trim/); assert.equal(card('Pack', plan).edit, null);
  // a day outside the schedule's weeks is said, not linked
  assert.deepEqual(BSTEP.card('Harvest', flower, T, { first: '2026-11-02', last: '2027-01-03' }).acts.map(a => a.kind + ' ' + a.text),
    ['off Oct 10 is before the first week on the Production schedule (Nov 2).']);
  // a date from another year carries its year
  assert.equal(lines(card('Harvest', Object.assign({}, flower, { harvest: '2025-12-30', trim: null }))).Harvested, 'Dec 30, 2025');
  // the page side: steps are buttons with no link inside, the Harvest hook is empty, a card's Save is the batch card's save
  assert.ok(html.includes('data-bstep="${esc(id)}"') && html.includes(".replace(/<\\/?(?:a|button)\\b[^>]*>/g, '')"), 'a step is a button and holds no link or button');
  assert.ok(/function harvestReport\(row\) \{\n  if \(!sb\) return null;/.test(html) && html.includes('HARV.report({ uid: u, links: S.hv.links.get(u)'), 'the Harvest hook is the Metrc harvest, read only when signed in');
  assert.ok(html.includes('if (!edOpenFrom(el, preset) && BPOP === P)') && html.includes("if (preset && preset.save && o.dirty) { edStatus(); edSave(); return true; }"),
    "a step card's Save opens the batch card on that date and saves through it (same checks, dry run, Done and Undo)");
  // Save is checked again at the press and the card stays open with the reason; a redraw that keeps a typed date still re-checks Save
  const fnBody = name => { const i = html.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return html.slice(i, html.indexOf('\n}\n', i)); };
  const save = fnBody('bpopSave');
  assert.ok(save.indexOf('if (!bpopPreview()) return;') >= 0 && save.indexOf('if (!bpopPreview()) return;') < save.indexOf('edOpenFrom(') && !save.includes('closeBPop()'),
    'Save never closes the card before the batch card has opened');
  assert.ok(/\} else if \(BPOP\.edit\) bpopPreview\(\);/.test(fnBody('btPopFollow')), 'a background read turns Save off (with the reason) while a date is typed');
  // the batch card: opening it closes any step card (one card at a time), carries a day typed in a step card, and says whether it opened
  const open = fnBody('edOpenFrom');
  assert.ok(open.includes('if (BPOP) closeBPop();') && open.indexOf('if (BPOP) closeBPop();') > open.indexOf('if (!edSetup(o, d)) return false;'), 'the pen closes an open step card once the batch card opens');
  assert.ok(/preset = \{ uid: BPOP\.uid, field: BPOP\.edit\.field, value: i\.value, seen: BPOP\.seen, save: false \}/.test(open), '"open it" carries the typed day into the batch card');
  assert.ok(!/\breturn;/.test(open), 'edOpenFrom always says whether it opened');
  console.log('batch steps: each step\'s card on made-up flower, pre-roll, vape and planned-trim rows; Pack/Roll and Pickup take a date where the batch can be edited; schedule days inside the sheet\'s weeks');
}

// the Metrc harvest behind a batch (HARV): which harvest a link means when names repeat across sites, the card's
// sections, the weights, the cases with nothing to show, and the printable report (made-up licenses and harvests)
{
  assert.deepEqual(HARV.SITE, BAT.SITE, "a harvest's site letter means what a batch code's does");
  const checked = { covered_to: '2026-12-21T16:05:00Z', synced_at: '2026-12-21T17:05:01Z', changed_at: '2026-12-20T22:20:00Z' };
  const clock = Date.parse('2026-12-21T17:07:00Z');
  assert.equal(HARV.through(checked, clock), '8:05 AM PT', 'use the successful cutoff even when a later job saved partial progress');
  assert.equal(HARV.through(checked, clock, true), 'Dec 21, 2026, 8:05 AM PT', 'the printed timestamp always includes the day');
  assert.equal(HARV.through({ covered_to: '2026-12-21T07:05:00Z' }, clock), 'Dec 20, 2026, 11:05 PM PT', 'show the prior Pacific day during the overnight pause');
  assert.equal(HARV.through({ covered_to: '2026-06-01T16:05:00Z' }, Date.parse('2026-06-01T17:05Z')), '9:05 AM PT', 'observe daylight time');
  for (const covered_to of [undefined, null, 'bad time']) assert.equal(HARV.through({ ...checked, covered_to }, clock), '');
  const hv = (license, site, name, x = {}) => Object.assign({ license, site, name, room: name.split('-')[0], strain_code: name.split('-')[1], strain: null,
    start_date: HARV.nameDay(name), finished_date: null, archived_date: null, plant_count: 62, wet_weight: 51110, packaged_weight: 7013.1847, waste_weight: 0,
    current_weight: 44096.8153, unit: 'Grams', package_count: 2, lab_state: 'NotSubmitted', harvest_type: 'WholePlant', drying_location: 'Dry Room', on_hold: false }, x);
  const idx = (...rows) => { const m = new Map(); rows.forEach(h => { if (!m.has(h.name)) m.set(h.name, []); m.get(h.name).push(h); }); return m; };
  const NAME = 'F2-2554-10292026';
  const sA = hv('LIC-S', 'S', NAME, { strain: 'Antidote' }), fA = hv('LIC-F', 'F', NAME, { strain: 'Antidote', plant_count: 40 });
  const label = s => ({ '23RD': '23rd (Slane)', '25TH': '25th (Filifera)', OLYMPIC: 'Olympic (Rio Verde)' })[s] || '';
  const ctx = (site, x = {}) => Object.assign({ site, siteFrom: '', label, strain: 'Antidote', coveredFrom: '2026-10-20', today: '2026-11-13' }, x);
  assert.equal(HARV.nameDay(NAME), '2026-10-29'); assert.equal(HARV.nameDay('Shake'), null);
  // 1. the harvest under the batch code's site wins, even over the license the job linked (it can be wrong while it backfills)
  let [e] = HARV.pick([{ name: NAME, license: 'LIC-S' }], idx(sA, fA), '25TH');
  assert.deepEqual([e.state, e.h.license, e.by, e.mismatch], ['found', 'LIC-F', 'site', false]);
  // 2. no site (a pre-roll code with no flower batch to go by): the linked license
  [e] = HARV.pick([{ name: NAME, license: 'LIC-S' }], idx(sA, fA), '');
  assert.deepEqual([e.state, e.h.license, e.by, e.mismatch], ['found', 'LIC-S', 'license', false]);
  // 3. none at the batch's site: the linked license's, flagged
  [e] = HARV.pick([{ name: NAME, license: 'LIC-S' }], idx(sA), '25TH');
  assert.deepEqual([e.state, e.h.license, e.by, e.mismatch], ['found', 'LIC-S', 'license', true]);
  let s = HARV.section(e, ctx('25TH'));
  assert.equal(s.notes[0].text, 'Metrc lists this harvest under 23rd (Slane); the batch code says 25th (Filifera).');
  assert.equal(s.notes[0].tone, 'warn');
  assert.match(HARV.section(e, ctx('25TH', { siteFrom: 'F2-A-102926-F' })).notes[0].text, /the flower batch it was rolled from \(F2-A-102926-F\) says 25th/);
  // 4. no license: the only harvest of that name, flagged when its site isn't the batch's
  [e] = HARV.pick([{ name: NAME, license: null }], idx(sA), '25TH');
  assert.deepEqual([e.state, e.by, e.mismatch], ['found', 'only', true]);
  [e] = HARV.pick([{ name: NAME, license: null }], idx(sA), '23RD');
  assert.deepEqual([e.by, e.mismatch], ['site', false]);
  // 5. several and nothing to choose by: each is shown, saying the name is used at more than one site
  [e] = HARV.pick([{ name: NAME, license: null }], idx(sA, fA), '');
  assert.equal(e.state, 'many');
  s = HARV.section(e, ctx(''));
  assert.equal(s.sub, 'Used at more than one site');
  assert.match(s.notes[0].text, /^Metrc has a harvest named F2-2554-10292026 at 25th \(Filifera\) and 23rd \(Slane\), and the batch code names no site\. Each is shown/);
  assert.deepEqual(s.alts.map(a => [a.sub, Object.fromEntries(a.lines).Plants]), [['25th (Filifera) · room F2', '40'], ['23rd (Slane) · room F2', '62']]);
  [e] = HARV.pick([{ name: NAME, license: null }], idx(sA, fA), 'OLYMPIC');
  assert.match(HARV.section(e, ctx('OLYMPIC')).notes[0].text, /none of them Olympic \(Rio Verde\), which the batch code says\./);
  // a found harvest's lines: pounds first, grams in small; Metrc's states in words
  [e] = HARV.pick([{ name: NAME, license: 'LIC-S' }], idx(sA), '23RD');
  s = HARV.section(e, ctx('23RD'));
  assert.equal(s.sub, '23rd (Slane) · room F2');
  assert.deepEqual(s.lines, [['Strain', 'Antidote'], ['Harvested', 'Oct 29'], ['Finished', 'Not finished in Metrc yet'],
    ['Plants', '62'], ['Wet weight', '112.7 lb', '51,110 g'], ['Packaged (dry)', '15.5 lb', '7,013 g'], ['Waste', '0 lb', '0 g'],
    ['Still in harvest', '97.2 lb', '44,097 g'], ['Packages', '2'], ['Lab testing', 'Not submitted'], ['On hold', 'No'], ['Drying', 'Dry Room']], 'site and room are in the section\'s sub-line');
  assert.deepEqual(s.notes, []);
  const held = HARV.section(HARV.pick([{ name: NAME }], idx(hv('LIC-S', 'S', NAME, { on_hold: true, finished_date: '2026-11-08', strain: null, strain_code: '2548' })), '23RD')[0], ctx('23RD', { strain: 'Bluebanger' }));
  assert.deepEqual(Object.fromEntries(held.lines.map(l => [l[0], l.slice(1)])).Strain, ['Bluebanger', "the sheet's name; Metrc gives strain 2548"], 'a strain code with no name: the sheet\'s strain');
  assert.equal(Object.fromEntries(held.lines).Finished, 'Nov 8');
  // a finished harvest has nothing "still in" it: Metrc writes what is left off as moisture loss at the finish
  assert.ok(!held.lines.some(l => l[0] === 'Still in harvest'), 'a finished harvest never says weight is still in it');
  assert.deepEqual(held.lines.find(l => l[0] === 'Left at finish (moisture loss)'), ['Left at finish (moisture loss)', '97.2 lb', '44,097 g']);
  assert.equal(Object.fromEntries(held.lines)['On hold'], 'Yes'); assert.ok(held.notes.some(n => n.text === 'Metrc has this harvest on hold.'));
  // weights
  assert.deepEqual(HARV.weight(51110, 'Grams'), { lb: '112.7 lb', g: '51,110 g' });
  assert.deepEqual(HARV.weight(200, 'Grams'), { lb: '0.44 lb', g: '200 g' }, 'under a pound keeps two places');
  assert.deepEqual(HARV.weight(2, 'Pounds'), { lb: '2 lb', g: '907 g' });
  assert.deepEqual(HARV.weight(1.5, 'Kilograms'), { lb: '3.3 lb', g: '1,500 g' });
  assert.deepEqual(HARV.weight(2400000, 'Grams'), { lb: '5,291.1 lb', g: '2,400,000 g' });
  assert.deepEqual(HARV.weight(5, 'Each'), { lb: '5 Each', g: '' }, 'a unit it doesn\'t know is shown as Metrc gives it');
  assert.equal(HARV.weight(null, 'Grams'), null); assert.equal(HARV.weight('', 'Grams'), null);
  assert.deepEqual(['NotSubmitted', 'TestPassed', 'TestFailed', 'SubmittedForTesting', 'SomethingNew'].map(HARV.labState), ['Not submitted', 'Passed', 'Failed', 'Submitted for testing', 'Something new']);
  // 6. a linked name with no harvest row yet: older ones are still being read; a newer one waits for the next read
  [e] = HARV.pick([{ name: 'F2-2501-05062026', license: null }], idx(sA), '23RD');
  assert.equal(e.state, 'unread');
  s = HARV.section(e, ctx('23RD'));
  assert.deepEqual([s.sub, s.tag, s.notes[0].text], ['', 'Not read from Metrc yet', 'Not read from Metrc yet (older harvests are still being read; check back tomorrow).']);
  assert.deepEqual(s.lines, [['Harvested', 'May 6', 'from the harvest name']]);
  [e] = HARV.pick([{ name: 'F2-2501-11092026', license: null }], idx(sA), '23RD');
  const checkTiming = 'Metrc checks run hourly except from midnight to 4 AM Pacific.';
  assert.equal(HARV.section(e, ctx('23RD')).notes[0].text, 'Not read from Metrc yet. ' + checkTiming);
  // 7. a blend: one section per source harvest, oldest first, and says it is a blend
  const R = HARV.report({ uid: ' 1a40x ', links: [{ name: NAME, license: 'LIC-S' }, { name: 'F1-2554-07252026', license: null }], byName: idx(sA, fA), site: '23RD',
    ctx: ctx('23RD'), read: 'Nov 13, 2026, 5:15 PM', sibs: x => x.state === 'found' ? [{ uid: '1A40Y', text: 'Antidote · 1g pre-roll · A-102926-1 · …000Y' }] : [] });
  assert.deepEqual([R.state, R.print, R.sections.map(x => [x.name, x.state, x.sibs.length])], ['ok', true, [['F1-2554-07252026', 'unread', 0], [NAME, 'found', 1]]]);
  assert.deepEqual(R.notes.map(n => n.text), ['A blend: Metrc lists 2 source harvests for this batch.', 'Metrc harvests through Nov 13, 2026, 5:15 PM.']);
  // 7b. a blend mixes sites by design: the batch's site (and its mismatch flag) holds only for the part harvested on the
  // batch's own day; the other parts go by the linked license, else their only harvest (no warning), else every candidate
  const T1 = 'F1-2424-07252026', T2 = 'FB-2424-07192026', T3 = 'F2-2424-09132026';
  const blendIx = idx(hv('LIC-S', 'S', T1), hv('LIC-I', 'I', T2), hv('LIC-S', 'S', T3), hv('LIC-I', 'I', T3), hv('LIC-F', 'F', 'F3-2424-08012026'), hv('LIC-O', 'O', 'F3-2424-08012026'));
  const blend = HARV.pick([{ name: T1, license: 'LIC-S' }, { name: T2, license: null }, { name: T3, license: null }, { name: 'F3-2424-08012026', license: null }], blendIx, '15TH', '2026-09-13');
  assert.deepEqual(blend.map(x => [x.name, x.state, x.h && x.h.license, x.mismatch, x.site]),
    [[T2, 'found', 'LIC-I', false, ''], [T1, 'found', 'LIC-S', false, ''], ['F3-2424-08012026', 'many', null, false, ''], [T3, 'found', 'LIC-I', false, '15TH']]);
  const bctx = ctx('15TH', { label: s => ({ '23RD': '23rd (Slane)', '25TH': '25th (Filifera)', '15TH': '15th (Imperial)', OLYMPIC: 'Olympic (Rio Verde)' })[s] || '' });
  assert.ok(blend.filter(x => x.state === 'found').every(x => !HARV.section(x, bctx).notes.some(n => n.tone === 'warn')), "a blend's parts from other sites carry no warning");
  assert.match(HARV.section(blend[2], bctx).notes[0].text, /at 25th \(Filifera\) and Olympic \(Rio Verde\), and nothing says which one this part of the blend came from\./);
  // the batch's own day at another site than the code says: still flagged
  const own = HARV.pick([{ name: T1, license: 'LIC-S' }, { name: T2, license: null }], blendIx, '15TH', '2026-07-25');
  assert.deepEqual(own.map(x => [x.name, x.mismatch]), [[T2, false], [T1, true]]);
  // a blend with no harvest on the batch's day: no part is held to the batch's site
  assert.ok(HARV.pick([{ name: T1, license: 'LIC-S' }, { name: T2, license: null }], blendIx, '15TH', '2026-09-28').every(x => !x.mismatch && x.site === ''));
  // a single source harvest keeps the batch's site whatever its day
  assert.deepEqual(HARV.pick([{ name: T1, license: 'LIC-S' }], blendIx, '15TH', '2026-09-28').map(x => [x.mismatch, x.site]), [[true, '15TH']]);
  // the report hands the day on
  assert.equal(HARV.report({ uid: 'X', links: [{ name: T1, license: 'LIC-S' }, { name: T2 }], byName: blendIx, site: '15TH', day: '2026-09-13', ctx: bctx })
    .sections.flatMap(x => x.notes).filter(n => n.tone === 'warn').length, 0);
  // an unread blend part not held to the batch's site keys on its license alone
  assert.equal(HARV.groupKey(HARV.pick([{ name: 'Z-1-01012026' }, { name: 'Z-2-01022026' }], new Map(), '23RD', '2026-03-03')[0], '23RD'), 'n:?|Z-1-01012026');
  // 8. no link at all (a vape from another maker, a batch the job hasn't looked up yet), and no tag: said, never guessed.
  // A new batch on the live sheet might still be waiting for the hourly sheet copy or its first Metrc check.
  const none = HARV.report({ uid: '1A40X', links: [], byName: idx(sA), site: '23RD', ctx: ctx('23RD') });
  assert.deepEqual([none.state, none.print, none.sections.length, none.notes[0].text], ['none', true, 0, 'No Metrc harvest is linked to this batch yet.']);
  assert.ok(!/Metrc names no harvest/.test(JSON.stringify(none)));
  const nouid = HARV.report({ uid: '', links: [{ name: NAME }], byName: idx(sA), site: '23RD', ctx: ctx('23RD') });
  assert.deepEqual([nouid.state, nouid.print], ['nouid', false]); assert.match(nouid.notes[0].text, /^No Metrc UID on the Batch Label Sheet/);
  // the same harvest for two batches: the same key; the other site's harvest of that name is not the same harvest
  const k = (links, site) => HARV.groupKey(HARV.pick(links, idx(sA, fA), site)[0], site);
  assert.equal(k([{ name: NAME, license: 'LIC-S' }], '23RD'), k([{ name: NAME, license: null }], '23RD'));
  assert.notEqual(k([{ name: NAME, license: 'LIC-S' }], '23RD'), k([{ name: NAME, license: 'LIC-S' }], '25TH'));
  assert.equal(k([{ name: NAME, license: null }], ''), '', 'several to choose from: no siblings');
  assert.equal(HARV.groupKey({ state: 'unread', name: 'X-1-01012026', license: '' }, '23RD'), 'n:23RD|X-1-01012026');
  // the printable report: the batch, its steps, each harvest, the other batches, when Metrc was read; it loads and links nothing
  const doc = HARV.printHTML({ title: 'Antidote <b>', code: 'F2-102926-A-S', kind: 'Flower', uid: '1A40X', where: '23rd (Slane), room F2', report: R,
    steps: [{ label: 'Harvest', text: 'Oct 29', state: 'done' }, { label: 'Trim', text: '', state: 'skip' }, { label: 'COA', text: '≈ Nov 18 expected', state: 'plan' }],
    generated: 'Nov 13, 2026, 5:20 PM', read: 'Nov 13, 2026, 5:15 PM' });
  assert.ok(doc.includes('Antidote &lt;b&gt;') && !doc.includes('Antidote <b>'), 'the report escapes what it shows');
  ['Metrc harvest report', 'F2-102926-A-S', 'Metrc tag 1A40X', 'Source harvests (2)', NAME, 'F1-2554-07252026', '112.7 lb', '51,110 g', 'Not read from Metrc yet',
    'Other batches on the sheet from these harvests', 'A-102926-1', 'Metrc harvests through Nov 13, 2026, 5:15 PM', 'printed Nov 13, 2026, 5:20 PM', '≈ Nov 18 expected', 'planned', 'passed']
    .forEach(t => assert.ok(doc.includes(t), `the report shows ${t}`));
  assert.ok(!/https?:|@|<script|<img|<link|<iframe|\bsrc=|\bhref=|url\(/i.test(doc), 'the report loads nothing, links nowhere and carries no e-mail address');
  const docNone = HARV.printHTML({ title: 'Potion', report: none, steps: [] });
  assert.ok(docNone.includes('Source harvest') && docNone.includes('No Metrc harvest is linked to this batch yet.') && !docNone.includes('hv-grid'));
  assert.ok(docNone.includes('hourly copy of the Batch Label Sheet') && docNone.includes(checkTiming),
    'the printed report explains the sheet delay and the overnight pause');
  assert.ok(!HARV.printHTML({ title: 'P', report: R, steps: [] }).includes('Metrc harvests through Nov 13, 2026, 5:15 PM.</p>'), 'other quiet notes stay off paper');
  // the page side: read only when signed in, only the harvests linked to the sheet's batches, again only when the job changed something
  const fnSrc = name => { const i = html.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return html.slice(i, html.indexOf('\n}\n', i)); };
  assert.ok(fnSrc('b2MetrcHTML').includes('HARV.CHECK_TIMING') && HARV.CHECK_TIMING === checkTiming,
    'Batch V2 uses the same Metrc schedule as the Harvest card');
  const lh = fnSrc('loadHarvests');
  // Exercise both real poll functions with only the one-row meta response. No harvests changed.
  {
    let failed = false;
    const el = {}, reads = [], row = { ...checked };
    const db = { from: table => ({ select: cols => ({ maybeSingle: async () => {
      reads.push([table, cols]);
      return failed ? { error: new Error('offline') } : { data: { ...row } };
    } }) }) };
    const S = { view: 'batches', bat: { rows: [] }, hv: { changed: row.changed_at, links: new Map() } };
    const B2 = { M: { from: '2026-12-01', to: '2026-12-30' }, hvErr: '', linksErr: '',
      hv: { changed: row.changed_at, links: new Map(), from: '2026-11-01', to: '2026-12-31' } };
    const make = new Function('HARV', 'PIPE', 'S', 'B2', 'sb', '$', `
      let hvLoading = false, b2HvLoading = false;
      function render() {}
      ${fnSrc('renderHarvestStatus')}}
      async ${lh}}
      async ${fnSrc('b2LoadMetrc')}}
      return { loadHarvests, b2LoadMetrc, renderHarvestStatus };
    `);
    const jobs = make(HARV, PIPE, S, B2, db, () => el);
    for (const [view, poll] of [['batches', jobs.loadHarvests], ['batches2', jobs.b2LoadMetrc]]) {
      S.view = view;
      row.covered_to = checked.covered_to;
      await poll(true);
      assert.equal(el.hidden, false);
      assert.match(el.textContent, /^Metrc harvests through .*8:05 AM PT$/);
      row.covered_to = '2026-12-21T17:05:00Z';
      await poll(true);
      assert.match(el.textContent, /9:05 AM PT$/, 'a successful unchanged check advances the time');
      failed = true;
      await poll(true);
      assert.match(el.textContent, /9:05 AM PT · Refresh failed$/, 'a failed poll retains the last confirmed time');
      failed = false;
    }
    assert.equal(reads.length, 6);
    assert.ok(reads.every(([table, cols]) => table === 'pipeline_harvests_meta' && cols.includes('covered_to')));
    make(HARV, PIPE, S, B2, null, () => el).renderHarvestStatus();
    assert.ok(el.hidden, 'signed out');
    S.view = 'week'; jobs.renderHarvestStatus(); assert.ok(el.hidden, 'the sheet status stays independent');
  }
  assert.ok(/if \(hvLoading \|\| !sb \|\| !S\.bat\) return;/.test(lh), 'harvests are read with the signed-in client, once the batches are in');
  assert.ok(lh.includes("H.changed !== (meta.changed_at || '')") && lh.includes(".in('name', part)") && lh.includes('S.bat.rows.forEach(r => (links.get('), 'only linked harvests, reloaded when the job changes them');
  // a not-quiet read right after the last one (the first open's loadBatches finishing after render() started a quiet
  // read) is not a Refresh: it must not download every link and harvest again
  assert.ok(/forced = !quiet && Date\.now\(\) - \(S\.hvAt \|\| 0\) > HV_FORCE_MS;/.test(lh) && /moved = !H \|\| forced \|\|/.test(lh) && !/moved = [^;]*!quiet/.test(lh),
    'only Refresh (a not-quiet read well after the last) forces the full re-read');
  // Show from a Harvest card works while a search is typed (renderBatches drops S.btOnly while S.q is set)
  const so = fnSrc('btShowOnly');
  assert.ok(so.indexOf("S.q = '';") >= 0 && so.indexOf("S.q = '';") < so.indexOf('S.btOnly = {') && so.indexOf('S.btOnly = {') < so.indexOf('\n  render();'), 'Show clears the search before it narrows the list');
  // the report's Letter portrait page is the report's own (a named page); printing any other view keeps the browser's choices
  assert.ok(/@page hvreport\{size:letter portrait;margin:12mm\}/.test(html) && html.includes('#hv-print{page:hvreport}') && !/@page\s*\{/.test(html), 'no page size for the whole document');
  // the printed timeline says each step as the board's track shows it (one rule: btTrackStates)
  const tsSrc = fnSrc('btTrackStates'), psLine = html.match(/const btPrintState = [^\n]+/)[0];
  const TS = new Function(`${tsSrc}\n}\n${psLine}\nreturn { btTrackStates, btPrintState };`)();
  const pr = (st, opt) => { const t = TS.btTrackStates(st, opt); return t.cls.map(TS.btPrintState); };
  const S6 = (...xs) => ['Harvest', 'Trim', 'Test', 'COA', 'Pack', 'Pickup'].map((label, i) => ({ label, state: xs[i] }));
  assert.deepEqual(pr(S6('done', 'none', 'done', 'done', 'done', 'none'), { finished: true }), ['done', 'past', 'done', 'done', 'done', 'past'], "a finished batch's blank Pickup was passed");
  assert.deepEqual(pr(S6('done', 'done', 'none', 'done', 'plan', 'none'), {}), ['done', 'done', 'past', 'done', 'plan', 'todo'], 'a blank Test before a done COA was passed');
  assert.deepEqual(pr(S6('done', 'done', 'none', 'none', 'done', 'none'), {}), ['done', 'done', 'past', 'past', 'done', 'next']);
  assert.deepEqual(pr([{ label: 'Harvest', state: 'none' }, { label: 'Trim', state: 'none' }, { label: 'Roll', state: 'plan' }, { label: 'Test', state: 'none' }], {}), ['past', 'past', 'plan', 'todo'],
    'a pre-roll with no harvest date before a skipped Trim: Harvest was passed too');
  assert.deepEqual(pr(S6('done', 'done', 'done', 'done', 'late', 'none'), { failed: true }), ['done', 'done', 'done', 'fail', 'plan', 'todo'], 'a failed COA: nothing after it is next');
  const ohp = fnSrc('openHarvestPrint');
  assert.ok(ohp.includes('btTrackStates(st, { finished: f.finished, failed: f.failed })') && ohp.includes('btPrintState(T.cls[i])'), 'the report takes its step states from the board\'s rule');
  assert.ok(fnSrc('btTrackHTML').includes('btTrackStates(steps0, opt)'), "the board's track uses the same rule");
  assert.ok(!/metrc_id|seen_at|last_modified/.test(html.slice(html.indexOf('const HV_COLS'), html.indexOf('let hvLoading'))), 'only the columns the card shows');
  assert.ok(/loadLabs\(quiet\); loadHarvests\(quiet\);/.test(fnSrc('loadBatches')), 'alongside the lab results on the Batches view');
  assert.ok(html.includes('body.hv-printing>:not(#hv-print){display:none!important}') && html.includes('<div id="hv-print" hidden'), 'printing the report prints only the report');
  assert.ok(html.includes('data-act="hv-open"') && html.includes("case 'hv-open': openHarvestPrint(b.dataset.key); break;") && html.includes("case 'bt-hv-only': btShowOnly("), 'the card opens the report and shows the other batches');
  assert.ok(/function btHarvSite\(r\) \{[\s\S]*?btFlowerOf\(r, harvest\)/.test(html), "a pre-roll's site is its flower batch's");
  console.log('harvests: the harvest under the batch\'s site, else the linked license, else the only one (flagged); several shown; not read yet, no link and no tag said; weights in pounds with grams; the report loads nothing');
}

// the plan's examples on the saved copy of the live sheet (2026-11-10), when that copy is on this computer
{
  const gridFile = path.join(liveDir, 'grid.json');
  if (existsSync(gridFile)) {
    const dense = rows => { for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = []; return rows; };
    const g = [];
    for (const d of JSON.parse(readFileSync(gridFile, 'utf8')).sheets[0].data)
      (d.rowData || []).forEach((row, i) => { g[(d.startRow || 0) + i] = (row.values || []).map(v => v.formattedValue || ''); });
    dense(g);
    EDIT.setToday('2026-11-09');
    const W = PIPE.parse(g), HEAD = 'NOVEMBER, MONDAY 9TH', JAR = s => `SORT/PACKAGE TO JARS (ADD VERIFICATION STICKER): \n${s} --- 3.5G & 1.5G BUDTENDER SAMPLE`;
    const okR = (r, why) => { assert.ok(r.ok, `${why}: ${r.message}`); return r; };
    const vo = okR(EDIT.prerollAmount(W, g, { date: '2026-11-12', strain: 'VOODOO', size: '1g', n: 450 }), 'live VOODOO 1g');
    assert.deepEqual(vo.cells.map(c => c.a1), ['B651', 'D650', 'F648', 'H647', 'J648', 'L647'], 'VOODOO 1g is six cells, Mon to Sat');
    assert.ok(vo.ops.every(o => o.expect === '1G PREROLL- 600' && o.text === '1G PREROLL- 450' && o.find.week === HEAD && o.find.owner === 'VOODOO'), 'only the number changes');
    assert.deepEqual([vo.intent, vo.summary], ['VOODOO 1g pre-rolls 600 to 450, every day of the run', 'Writes 6 cells: 1G PREROLL- 450 on Mon to Sat']);
    EDIT.setToday('2026-11-10');   // the day the test copy run found it: from Thursday, Monday is past and keeps its amount
    const vt = okR(EDIT.prerollAmount(W, g, { date: '2026-11-12', strain: 'VOODOO', size: '1g', n: 450 }), 'live VOODOO 1g on Tuesday');
    assert.deepEqual([vt.cells.map(c => c.a1), vt.intent, vt.summary], [['D650', 'F648', 'H647', 'J648', 'L647'],
      'VOODOO 1g pre-rolls 600 to 450, every day of the run from today', 'Writes 5 cells: 1G PREROLL- 450 on Tue to Sat (Mon is past and keeps its amount)']);
    EDIT.setToday('2026-11-09');
    const bm = okR(EDIT.jarStrain(W, g, { date: '2026-11-11', strain: 'BLACK MAGIC', to: 'TEA PARTY' }), 'live BLACK MAGIC jars');
    assert.deepEqual(bm.cells.map(c => c.a1), ['A673', 'C671', 'E669']);
    assert.ok(bm.ops.every(o => o.expect === JAR('BLACK MAGIC') && o.text === JAR('TEA PARTY')));
    const mon = W.find(w => w.start === '2026-11-09').days[0].items.find(i => i.type === 'crew' && /LORENZO TRIM/.test(i.title));
    const cr = okR(EDIT.crew(W, g, { date: '2026-11-09', cell: mon.cell, people: [{ name: 'LORENZO', st: 'OFF' }, { name: 'JUSTIN', st: 'DISTRO' }] }), 'live crew');
    assert.deepEqual([cr.cells[0].a1, cr.ops[0].expect, cr.ops[0].text, cr.ops[0].find], ['A642', 'JUSTIN DISTRO / LORENZO TRIM', 'LORENZO OFF / JUSTIN DISTRO', { week: HEAD, day: 0 }]);
    // a status change keeps how Victoria joined the note ("FOR PORTAL WORK", not "- PORTAL WORK")
    const ocDay = W.find(w => w.start === '2026-11-09').days.find(d => d.items.some(i => i.type === 'crew' && i.cell && /ON CALL FOR PORTAL WORK/.test(g[i.cell[0]][i.cell[1]])));
    if (ocDay) {
      const oc = ocDay.items.find(i => i.type === 'crew' && i.cell && /ON CALL FOR PORTAL WORK/.test(g[i.cell[0]][i.cell[1]]));
      const note = WEEK.parseCrew(g[oc.cell[0]][oc.cell[1]]).people.NOURI.note;
      assert.equal(okR(EDIT.crew(W, g, { date: ocDay.date, cell: oc.cell, people: [{ name: 'NOURI', st: 'OFF', note }] }), 'on call to off').ops[0].text, 'NOURI OFF FOR PORTAL WORK');
    }
    const nb = okR(EDIT.taskText(W, g, { date: '2026-11-12', cell: [665, 6], text: 'STAGE DEC DROP 2 FOR NABIS' }), 'live Nabis line');
    assert.deepEqual([nb.cells[0].a1, nb.ops[0].expect], ['G666', 'STAGE DEC DROP 3 FOR NABIS']);
    // every pre-roll amount and jar line from Nov 9 on can be rewritten on its own day and reads back
    let tried = 0;
    for (const w of W.filter(x => x.start >= '2026-11-09')) for (const d of w.days) {
      const lines = d.items.filter(i => i.type === 'prerolls').flatMap(i => i.lines);
      for (const size of ['5pk', '1g']) {
        const l = lines.find(x => x.size === size && x.cell);
        if (l) { okR(EDIT.prerollAmount(W, g, { date: d.date, strain: l.strain, size, n: l.n + 1, only: true, cell: l.cell }), `${d.date} ${l.strain} ${size}`); tried++; }
      }
      const jl = d.items.filter(i => i.type === 'jars').flatMap(i => i.lines).find(x => x.cell);
      if (jl) { okR(EDIT.jarStrain(W, g, { date: d.date, strain: jl.strain, to: 'ZZTEST', only: true, cell: jl.cell }), `${d.date} ${jl.strain} jars`); tried++; }
    }
    // release 1b, adding a line: the design's two examples, the full Monday of the last week, and every day from today on
    let adds = 0;
    {
      EDIT.setToday('2026-11-10');
      const no = (r, re, why) => { assert.equal(r.ok, false, why); assert.match(r.message, re, why); assert.ok(!/—/.test(r.message), 'no em dash in messages'); };
      const ad = okR(EDIT.addItem(W, g, { mode: 'copy', date: '2026-11-19', source: { date: '2026-11-20', text: g[678][8] } }), 'live copy of I679 to Thu Nov 19');
      assert.deepEqual([ad.cells[0].a1, ad.cells[0].like, ad.ops[0].find, ad.ops[0].like, ad.summary, ad.reads], ['G682', 'I679',
        { week: 'NOVEMBER, MONDAY 16TH', day: 3, after: 'TBD - TESTING SCHEDULED FOR DEC PREROLL DROP ', afterOwner: '' },
        { week: 'NOVEMBER, MONDAY 16TH', day: 4, text: 'DEC DROP 1 - STAGE FOR NABIS PICKUP' },
        'Adds 1 line: DEC DROP 1 - STAGE FOR NABIS PICKUP on Thu (G682), styled like I679', ['Thu Nov 19: Orders & Nabis, DEC DROP 1']], 'the CONTRACT.md example: G682 under G681');
      const aj = okR(EDIT.addItem(W, g, { mode: 'jars', date: '2026-11-12', strain: 'TEA PARTY' }), 'live jars on Thu Nov 12');
      assert.deepEqual([aj.cells[0].a1, aj.ops[0].text, aj.ops[0].find.after], ['G667', JAR('TEA PARTY'), 'STAGE DEC DROP 3 FOR NABIS'], 'jars go to G667, under G666');
      no(EDIT.addItem(W, g, { mode: 'jars', date: '2026-11-12', strain: 'THE VOID' }), /not jars/, 'live THE VOID reads as an order');
      no(EDIT.addItem(W, g, { mode: 'jars', date: '2027-01-18', strain: 'TEA PARTY' }), /^Monday, Jan 18 is in the last week in the sheet/, 'Mon Jan 18 has no row left (A869, A870)');
      for (const w of W.filter(x => x.start >= '2026-11-09')) for (const d of w.days) {
        if (EDIT.beforeToday(d.date)) continue;
        if (EDIT.slotOf(W, g, d.date).full) { no(EDIT.addItem(W, g, { mode: 'copy', date: d.date, source: {} }), /no row left|no empty row/, `${d.date} is full`); continue; }
        const src = EDIT.addSources(W, g, d.date)[0];
        if (src) { okR(EDIT.addItem(W, g, { mode: 'copy', date: d.date, source: src }), `${d.date} copy of ${src.text}`); adds++; }
        okR(EDIT.addItem(W, g, { mode: 'jars', date: d.date, strain: 'ZZTEST' }), `${d.date} jars`); adds++;
        if (!d.items.some(i => i.type === 'crew')) { okR(EDIT.addItem(W, g, { mode: 'crew', date: d.date, people: [{ name: 'DREA', st: 'LEAD' }] }), `${d.date} Who's on`); adds++; }
      }
      EDIT.setToday('2026-11-09');
    }
    // the whole tab gives the same cells as the saved part of it
    const metaFile = path.join(liveDir, 'meta.json');
    if (existsSync(metaFile)) {
      const full = dense(JSON.parse(readFileSync(metaFile, 'utf8')).grid.rowData.map(r => (r.values || []).map(v => v.formattedValue || '')));
      const vf = okR(EDIT.prerollAmount(PIPE.parse(full), full, { date: '2026-11-12', strain: 'VOODOO', size: '1g', n: 450 }), 'whole tab VOODOO 1g');
      assert.deepEqual(vf.ops, vo.ops, 'the whole tab gives the same ops');
    }
    // one supply row from the saved DISTRO SUPPLY tab
    const supDir = path.join(liveDir, 'sup');
    const dsFile = existsSync(supDir) && readdirSync(supDir).filter(f => /^ds-\d+\.csv$/.test(f)).sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]).pop();
    if (dsFile) {
      const ds = SUP.parse(readFileSync(path.join(supDir, dsFile), 'utf8'), 'DISTRO SUPPLY');
      const it = ds.items.find(i => i.name === 'Black Light - 3.5g - Label');
      const s = okR(EDIT.supply(ds, { item: it, header: '23RD', value: 5000 }), 'live supply count');
      assert.deepEqual([s.cells[0].a1, s.ops[0].expect, s.ops[0].text, s.ops[0].number, s.ops[0].find], ['F11', '5250', '5000', true, { item: 'Black Light - 3.5g - Label', category: 'LABEL', header: '23RD' }]);
      const st = okR(EDIT.supply(ds, { item: it, header: 'STATUS', value: 'Running low' }), 'live supply status');
      assert.deepEqual([st.cells[0].a1, st.ops[0].expect, st.ops[0].text], ['D11', 'IN STOCK', 'RUNNING LOW']);
    }
    console.log(`edit model on the saved live sheet: the plan's examples match (VOODOO 6 cells, BLACK MAGIC jars, A642, G666${dsFile ? ', a supply row' : ''}); ${tried} more amounts and jar lines rewrite and read back`);
    console.log(`adding a line on the saved live sheet: copy of I679 lands at G682, jars at G667, Mon Jan 18 is full; ${adds} more adds from today on build and read back`);
  }
}
// Batch V2 (beta, view only): lanes per grow room from the plan, the batch codes and the trim sheets; harvests merged per
// room and day; a planned trim the trim sheets already have drawn once, as done; drying from the latest harvest before a trim
{
  const b2Src = html.split('/* ===== BATCH V2 MODEL START =====')[1].split('/* ===== BATCH V2 MODEL END ===== */')[0];
  const BT2 = new Function('PIPE', 'BAT', 'TRIMY', 'ACT', `/*${b2Src}; return BT2;`)(PIPE, BAT, TRIMY, ACT);
  assert.ok(ACT.NOT_COUNTED instanceof RegExp && ACT.NOT_COUNTED.test('PACKAGING') && !ACT.NOT_COUNTED.test('DONE'), "ACT exports NOT_COUNTED (Pack counts a row as ACT does)");
  const hvL = (site, room, title) => ({ type: 'harvest', title, site, room, crew: '', strains: [], notes: [] });
  const trL = (site, room, crew, strains) => ({ type: 'trim', title: 'TRIM - ' + crew, site, room, crew, strains, notes: [] });
  const days = {
    '2026-08-01': [hvL('23RD', '1', 'HARVEST @ 23RD- ROOM 1')],
    '2026-08-02': [trL('OLYMPIC', '2', 'NOURI', [])],                                   // the trim sheet says room 1
    '2026-09-01': [hvL('', '', 'Harvest - 2 rooms / 2 facilities')],                     // no site: not on the timeline
    '2026-09-30': [hvL('23RD', '1', 'HARVEST @ 23RD- ROOM 1')],
    '2026-10-01': [trL('23RD', '1', 'JUSTIN', [{ strain: 'TIDE', n: 6 }])],                // 1 day after a harvest: not its drying
    '2026-10-03': [hvL('25TH', '2', 'HARVEST @ 25TH- ROOM 2')],
    '2026-10-05': [hvL('25TH', '2', 'HARVEST @ 25TH- ROOM 2')],
    '2026-10-15': [trL('25TH', '2', 'JUSTIN', [{ strain: 'RIPTIDE', n: 5 }])],
    '2026-10-16': [trL('25TH', '2', 'JUSTIN', [{ strain: 'RIPTIDE', n: 5 }])],
    '2026-10-20': [trL('25TH', '1', 'JUSTIN', [])],                                     // past, after the site's first tab, no tab
    '2026-11-20': [trL('IMPERIAL', 'A', 'NOURI', [{ strain: 'ZANGBANGER', n: 8 }])],
    '2026-11-21': [trL('IMPERIAL', 'A', 'NOURI', [{ strain: 'ZANGBANGER', n: 8 }])],
  };
  const weeks = [{ start: '2026-07-27', days: Object.entries(days).map(([date, items]) => ({ date, items })) }];
  const rows = [
    { batch_code: 'F2-RT-10526-F', strain: 'Riptide', item: 'FLOWER', harvest_date: '2026-10-05', status: 'WAITING FOR TESTING' },
    { batch_code: 'RT-10526-1', strain: 'RIPTIDE', item: '1G Preroll', harvest_date: '2026-10-05' },   // no site: the flower batch's
    { batch_code: 'FA-Z-9126-I', strain: 'Zangbanger', item: 'FLOWER', harvest_date: '2026-09-03' },   // HRVST DATE wins over 9/1
    { batch_code: 'F3-TB-91526-F', strain: 'Tidebanger', item: 'FLOWER', harvest_date: '' },          // the code's day
    { batch_code: 'TB-91526-F-5PK', strain: 'Tidebanger', item: '5PK', harvest_date: '2026-09-15' },  // a site, no room
    { batch_code: 'X-80126-1', strain: 'Nobody', item: '1G', harvest_date: '2026-08-01' },            // no site, no flower batch
  ];
  const tr = (file, site, room, tab, start, end, lights, strain, bigs, littles) =>
    ({ file, tab, block: 0, line: 0, site, room, start_date: start, end_date: end, lights, strain, bigs_g: bigs, littles_g: littles, trim_g: 0 });
  const ev = TRIMY.events([
    tr('F', '25TH', '3', 'Sep 25-26', '2026-09-25', '2026-09-26', 20, 'Tidebanger', 30000, 8000),
    tr('F', '25TH', '2', 'Oct 15-16', '2026-10-15', '2026-10-16', 20, 'Riptide', 30000, 8000),
    tr('I', '15TH', 'A', 'Sep 13-14', '2026-09-13', '2026-09-14', 30, 'Zangbanger', 40000, 10000),
    tr('O', 'OLYMPIC', '1', 'Aug 2', '2026-08-02', '2026-08-02', 40, 'Tide', 50000, 10000),
  ]);
  const M = BT2.build({ weeks, rows, ev, today: '2026-11-13', spread: 0.12 });
  assert.deepEqual(M.lanes.map(l => l.key), ['23RD|1', '25TH|1', '25TH|2', '25TH|3', '15TH|A', 'OLYMPIC|1'], 'lanes: sites in order, rooms numbers first');
  const H = id => M.harvests.find(h => h.id === 'h:' + id);
  assert.deepEqual(H('25TH|2|2026-10-05').plan.length, 1);
  assert.deepEqual(H('25TH|2|2026-10-05').batches.map(b => [b.code, b.from]), [['F2-RT-10526-F', ''], ['RT-10526-1', 'F2-RT-10526-F']],
    'the plan line and the batch codes of one room and day are one harvest; a site-less pre-roll joins its flower batch');
  assert.deepEqual(H('25TH|2|2026-10-05').strains, ['RIPTIDE']);
  assert.equal(H('15TH|A|2026-09-03').batches[0].codeDate, '2026-09-01', 'HRVST DATE wins; the code day is kept for the card');
  assert.deepEqual(H('25TH|3|2026-09-15').batches.map(b => [b.code, !!b.noRoom]), [['F3-TB-91526-F', false], ['TB-91526-F-5PK', true]],
    'a code with a site but no room joins the one room of that site harvested that day');
  assert.deepEqual(M.loose.map(z => z.kind + ' ' + z.date), ['harvest 2026-09-01', 'batch 2026-08-01'], 'what names no site stays off the timeline');
  // trims: the plan's Oct 15-16 is the trim sheet's tab, drawn once as done; the IMPERIAL days are one planned 15th trim
  const T = k => M.trims.filter(t => t.key === k);
  assert.equal(T('25TH|2').length, 1, 'a planned trim the trim sheets have is drawn once');
  assert.ok(T('25TH|2')[0].done && T('25TH|2')[0].plan.length === 1 && T('25TH|2')[0].plan[0].crew === 'JUSTIN', 'as done, with the plan on it');
  const imp = T('15TH|A').filter(t => !t.done);
  assert.deepEqual(imp.map(t => [t.start, t.end, t.plan[0].siteSaid.join()]), [['2026-11-20', '2026-11-21', 'IMPERIAL']], 'consecutive days are one trim; IMPERIAL is the 15th');
  assert.ok(imp[0].est && imp[0].est.lights === 30 && Math.abs(imp[0].est.lb - 50000 / TRIMY.LB) < 0.01, "a planned trim carries the trim sheets' estimate");
  assert.ok(T('23RD|1').length === 1 && !T('23RD|1')[0].done && !T('23RD|1')[0].missed, 'before a site has any tab, a past plan is not called missed');
  assert.ok(M.trims.find(t => t.key === '25TH|1' && !t.done).missed, 'a past plan no tab has, after the first tab, is missed');
  assert.ok(!M.lanes.some(l => l.key === 'OLYMPIC|2') && T('OLYMPIC|1')[0].plan[0].roomSaid === '2',
    "a plan the trim sheets put in another room joins that room's one unclaimed tab, noting the room the sheet said");
  // drying: the later of two harvests before a trim; not under 3 days, not over 30
  assert.deepEqual(M.drying.map(d => [d.key, d.a, d.b, d.days]),
    [['15TH|A', '2026-09-03', '2026-09-13', 10], ['25TH|3', '2026-09-15', '2026-09-25', 10], ['25TH|2', '2026-10-05', '2026-10-15', 10]], 'drying links');
  assert.ok(!H('25TH|2|2026-10-03').trim && !H('23RD|1|2026-08-01').trim && !H('23RD|1|2026-09-30').trim);
  assert.ok(M.from <= '2026-07-27' && new Date(M.from + 'T12:00:00Z').getUTCDay() === 1 && new Date(M.to + 'T12:00:00Z').getUTCDay() === 0, 'Monday to Sunday');
  // without the trim sheets (no sign-in) every trim is the plan's, planned, with no estimate
  const P = BT2.build({ weeks, rows, ev: null, today: '2026-11-13' });
  assert.ok(P.trims.every(t => !t.done && !t.est && !t.missed) && P.trims.length === 5, 'plan only: 5 planned trims');
  assert.deepEqual(P.drying.map(d => d.key), ['25TH|2'], 'plan only: drying to the planned trim');
  console.log(`batch V2 model: ${M.lanes.length} lanes from plan + codes + trim tabs, harvests merged per room and day, a planned trim already done drawn once, ${M.drying.length} drying links`);
  // review fixes (2026-11-13), from the live sheets:
  // drying goes to the tab that lists the harvest's strains, not the first trim 3 days on (Olympic room 1, Jul 29: the Aug 2
  // tab holds room 2's strains, the Aug 8-9 tab the harvest's); a harvest with no strains takes the trim nearest 9 days
  const days2 = {
    '2026-03-01': [hvL('25TH', '', 'HARVEST @ 25TH')],                                   // a site, no room, no strains
    '2026-06-01': [hvL('23RD', '2', 'HARVEST @ 23RD- ROOM 2')],
    '2026-06-04': [trL('23RD', '2', 'JUSTIN', [])],
    '2026-06-11': [trL('23RD', '2', 'JUSTIN', [])],
  };
  const weeks2 = [{ start: '2026-02-23', days: Object.entries(days2).map(([date, items]) => ({ date, items })) }];
  const rows2 = [
    { batch_code: 'F1-BM-72926-O', strain: 'Black Magic', item: 'FLOWER', harvest_date: '2026-07-29' },
    { batch_code: 'TB-91526-F-5PK', strain: 'Tidebanger', item: '5PK', harvest_date: '2026-09-15' },    // a site, no room, alone that day
    { batch_code: 'F1-82426-A-F', strain: 'ANTIDOTE', item: 'FLOWER', harvest_date: '2026-08-03' },     // HRVST DATE a typo: siblings say 8/24
    { batch_code: 'F1-ZB-82426-F-1', strain: 'ZANGBANGER', item: '1G', harvest_date: '2026-08-24' },
    { batch_code: 'F3-N-61026-F', strain: 'Nebula', item: 'FLOWER', harvest_date: '2026-05-01' },       // only the code's day reaches a trim
    { batch_code: 'F2-W-71026-F', strain: 'Wizzy', item: 'FLOWER', harvest_date: '2026-07-01' },        // nothing settles it: marked
    { batch_code: 'TP-10226-1', strain: 'Tea Party', item: '1G Preroll', harvest_date: null },          // 10226 reads two ways
    { batch_code: 'FA-TP-10226-I', strain: 'TEA PARTY', item: 'FLOWER', harvest_date: '2026-10-02' },
    { batch_code: 'Q-11126-1', strain: 'Quasar', item: '1G Preroll', harvest_date: '' },                // no day at all
  ];
  const ev2 = TRIMY.events([
    tr('O', 'OLYMPIC', '1', 'Aug 2', '2026-08-02', '2026-08-02', 20, 'Dark Matter', 30000, 8000),
    tr('O', 'OLYMPIC', '1', 'Aug 8-9', '2026-08-08', '2026-08-09', 20, 'Black Magic', 30000, 8000),
    tr('F', '25TH', '3', 'Sep 25-26', '2026-09-25', '2026-09-26', 20, 'Tide Banger', 30000, 8000),
    tr('F', '25TH', '3', 'June 20', '2026-06-20', '2026-06-20', 20, 'Nebula', 30000, 8000),
    tr('F', '25TH', '1', 'Sep 3-5', '2026-09-03', '2026-09-05', 20, 'Antidote', 30000, 8000),
  ]);
  const M2 = BT2.build({ weeks: weeks2, rows: rows2, ev: ev2, today: '2026-11-13' });
  const H2 = id => M2.harvests.find(h => h.id === 'h:' + id);
  assert.equal(BT2.sBase('BLACK LIGHT #6'), 'BLACK LIGHT'); assert.equal(BT2.sBase('M8'), 'VOODOO');
  assert.deepEqual(M2.drying.filter(d => d.key === 'OLYMPIC|1').map(d => [d.a, d.b, d.days]), [['2026-07-29', '2026-08-08', 10]],
    "drying skips a 4-day tab that lists none of the harvest's strains for the 10-day tab that lists them");
  assert.deepEqual(M2.drying.filter(d => d.key === '23RD|2').map(d => [d.a, d.b]), [['2026-06-01', '2026-06-11']], 'no strains: the trim nearest 9 days');
  // a code with a site but no room goes to the room of the site's tab that lists its strain; a plan line with none keeps its lane
  const tb = H2('25TH|3|2026-09-15');
  assert.ok(tb && tb.batches[0].noRoom && /Sep 25-26/.test(tb.batches[0].roomBy) && tb.trim === 't:25TH|3|2026-09-25', 'a roomless code joins the room its trim sheet tab says, and dries to it');
  const nr = M2.lanes.find(l => l.key === '25TH|');
  assert.ok(nr && nr.noRoom === 'sheet' && nr.harvests.length === 1, "a pipeline sheet line with a site and no room keeps a lane of its own, labelled as the sheet's");
  const P2 = BT2.build({ weeks: [{ days: [{ date: '2026-09-25', items: [trL('25TH', '3', 'JUSTIN', [{ strain: 'TIDEBANGER', n: 6 }])] },
    { date: '2026-10-10', items: [trL('25TH', '2', 'JUSTIN', [{ strain: 'RIPTIDE', n: 6 }])] }] }], rows: rows2.slice(1, 2), ev: null, today: '2026-11-13' });
  assert.ok(P2.harvests.length === 1 && P2.harvests[0].key === '25TH|3' && !P2.lanes.some(l => !l.room), 'signed out: the room of the planned trim that lists the strain');
  // HRVST DATE vs the code's day
  const ant = M2.harvests.flatMap(h => h.batches.map(b => [h.key, h.date, b])).find(x => x[2].code === 'F1-82426-A-F');
  assert.deepEqual([ant[0], ant[1], ant[2].hrvst, !!ant[2].conflict], ['25TH|1', '2026-08-24', '2026-08-03', false], "a batch goes on the code's day its siblings carry");
  assert.ok(!H2('25TH|1|2026-08-03') && H2('25TH|1|2026-08-24').trim === 't:25TH|1|2026-09-03', 'one harvest, and it reaches its trim');
  const neb = H2('25TH|3|2026-06-10');
  assert.ok(neb && neb.batches[0].hrvst === '2026-05-01' && neb.trim === 't:25TH|3|2026-06-20', "the code's day when only it reaches a trim");
  const wz = H2('25TH|2|2026-07-01');
  assert.ok(wz && wz.conflict && wz.batches[0].codeDate === '2026-07-10', 'nothing settles it: HRVST DATE, marked as disagreeing');
  // a batch with no readable day: the day of the same strain's batch with the same code digits, else listed as off the timeline
  const tp = H2('15TH|A|2026-10-02').batches.find(b => b.code === 'TP-10226-1');
  assert.ok(tp && tp.dateFrom === 'FA-TP-10226-I' && tp.from === 'FA-TP-10226-I', "an ambiguous code day takes its flower batch's day");
  assert.deepEqual(M2.loose.filter(z => z.kind === 'nodate').map(z => z.b.code), ['Q-11126-1'], 'a batch with no day at all is listed, not dropped');
  console.log(`batch V2 review fixes: drying by strain, roomless codes placed by their trim, HRVST DATE vs code day settled or marked, dateless batches kept`);
  // drawn one lane per site (Gianni, 2026-11-15: "Don't split them up by room"): the four sites always, in the page's order;
  // a harvest, its drying and the trim it dried for are one unit (one track); units that overlap get different tracks
  assert.deepEqual(M.sites.map(L => L.site), ['23RD', '25TH', '15TH', 'OLYMPIC'], 'one lane per site, in order');
  assert.deepEqual(P2.sites.map(L => [L.site, L.units.length]), [['23RD', 0], ['25TH', 2], ['15TH', 0], ['OLYMPIC', 0]], 'every site shows, even with nothing on it');
  const f25 = M.sites.find(L => L.site === '25TH').units;
  const pair = f25.find(u => u.id === 'h:25TH|2|2026-10-05');
  assert.ok(pair && pair.t && pair.t.id === 't:25TH|2|2026-10-15' && pair.start === '2026-10-05' && pair.end === '2026-10-16',
    'a harvest and the trim it dried for are one unit, harvest day to the last trim day');
  assert.ok(!f25.some(u => u !== pair && u.t && u.t.id === pair.t.id), 'its trim is not drawn again on its own');
  assert.ok(f25.some(u => u.id === 'h:25TH|2|2026-10-03' && !u.t) && f25.some(u => !u.h && u.t && u.t.key === '25TH|1'), 'a harvest with no trim, and a trim no harvest leads to, are units of their own');
  assert.equal(M.sites.reduce((a, L) => a + L.units.filter(u => u.h).length, 0), M.harvests.length, 'every harvest is in a site lane once');
  assert.equal(M.sites.reduce((a, L) => a + L.units.filter(u => u.t).length, 0), M.trims.length, 'every trim is in a site lane once');
  const dayU = us => us.map(u => ({ a: BT2.gap('2026-01-01', u.start), b: BT2.gap('2026-01-01', u.end) + 1 }));
  const pk = BT2.pack(dayU(f25)), tk = id => pk.track[f25.findIndex(u => u.id === id)];
  const room3 = f25.find(u => u.h && u.h.key === '25TH|3'), room1 = f25.find(u => !u.h && u.t.key === '25TH|1');
  assert.ok(room3.end >= '2026-09-25' && tk(room3.id) === 0, 'the first unit takes the first track');
  assert.equal(tk('h:25TH|2|2026-10-03'), 0, 'a unit that starts after the last one on a track ends goes on that track');
  assert.ok(tk('h:25TH|2|2026-10-05') === 0 && tk(room1.id) === 0 && pk.n === 1, 'units one after another share one track');
  // two rooms of one site at once: room 1 harvests Oct 1 and trims Oct 10, room 2 harvests Oct 3 and trims Oct 12-13
  const ov = BT2.build({ weeks: [{ days: [{ date: '2026-10-01', items: [hvL('25TH', '1', 'HARVEST @ 25TH- ROOM 1')] },
    { date: '2026-10-03', items: [hvL('25TH', '2', 'HARVEST @ 25TH- ROOM 2')] }, { date: '2026-10-10', items: [trL('25TH', '1', 'JUSTIN', [])] },
    { date: '2026-10-12', items: [trL('25TH', '2', 'JUSTIN', [])] }, { date: '2026-10-13', items: [trL('25TH', '2', 'JUSTIN', [])] },
    { date: '2026-10-15', items: [hvL('25TH', '3', 'HARVEST @ 25TH- ROOM 3')] }] }], rows: [], ev: null, today: '2026-11-13' });
  const ou = ov.sites.find(L => L.site === '25TH').units, op = BT2.pack(dayU(ou));
  assert.deepEqual(ou.map((u, i) => [u.id, u.t ? u.t.id : '', op.track[i]]),
    [['h:25TH|1|2026-10-01', 't:25TH|1|2026-10-10', 0], ['h:25TH|2|2026-10-03', 't:25TH|2|2026-10-12', 1], ['h:25TH|3|2026-10-15', '', 0]],
    "overlapping rooms get different tracks, each harvest with its drying and trim on one; the next free track is reused");
  assert.equal(op.n, 2);
  assert.deepEqual(BT2.pack([{ a: 0, b: 10 }, { a: 5, b: 8 }, { a: 10, b: 12 }, { a: 8, b: 9 }]), { track: [0, 1, 0, 1], n: 2 },
    'greedy by start: the first track free at the start; a unit may start where another ends');
  assert.deepEqual(BT2.pack([{ a: 0, b: 5 }, { a: 1, b: 4 }, { a: 2, b: 3 }]), { track: [0, 1, 2], n: 3 }, 'three at once: three tracks');
  assert.deepEqual(BT2.pack([]), { track: [], n: 0 });
  // bubble words
  assert.equal(BT2.bubble('H', '1', 412.4), 'H: RM1: 412 lbs', 'a harvest with its Metrc wet weight');
  assert.equal(BT2.bubble('T', '1', 132.2), 'T: RM1: 132 lbs', 'a trim on the trim sheets');
  assert.equal(BT2.bubble('T', '1', 110.6, true), 'T: RM1: ≈111 lbs', 'a planned trim, estimated');
  assert.equal(BT2.bubble('H', '1', null), 'H: RM1', 'no pounds known: none shown');
  assert.equal(BT2.bubble('T', '2', 0), 'T: RM2', 'zero pounds: none shown');
  assert.equal(BT2.bubble('H', '', null), 'H: RM?', 'a room not known');
  assert.equal(BT2.bubble('H', 'A', 1234), 'H: RMA: 1,234 lbs', 'a lettered room; thousands');
  assert.equal(BT2.bubble('H', '2', 756, false, true), 'H: RM2: 756', 'short: no " lbs"');
  // a harvest's Metrc wet weight: its site, room and day (within 2 days), each Metrc harvest once, the nearer harvest's
  const mh = (name, site, room, day, wet, unit) => ({ license: 'L-' + site, name, site, room, start_date: day, wet_weight: wet, unit: unit || 'Grams', strain: 'Tide', plant_count: 60 });
  const h5 = { site: '25TH', room: '2', date: '2026-10-05' }, h1 = { site: '25TH', room: '2', date: '2026-10-01' };
  const mrows = [mh('F2-1-10052026', 'F', 'F2', '2026-10-05', 45359.237), mh('F2-1-10052026', 'F', 'F2', '2026-10-05', 45359.237),
    mh('F2-2-10062026', 'F', 'F2', '2026-10-06T00:00:00', 2, 'Pounds'), mh('F2-3-10052026', 'F', null, '2026-10-05', 1, 'Kilograms'),
    mh('F1-4-10052026', 'F', 'F1', '2026-10-05', 9e5), mh('F2-5-10052026', 'S', 'F2', '2026-10-05', 9e5), mh('F2-6-10152026', 'F', 'F2', '2026-10-15', 9e5),
    mh('F2-7-10032026', 'F', 'F2', '2026-10-03', 9e5), mh('F2-8-10052026', 'F', 'F2', '2026-10-05', null)];
  const w5 = BT2.metrc(h5, mrows, [h5, h1]);
  assert.deepEqual(w5.list.map(r => r.name), ['F2-1-10052026', 'F2-2-10062026', 'F2-3-10052026', 'F2-8-10052026'],
    "its site, room (or none named) and day, once each; not another room, site or week; Oct 3 is nearer the Oct 1 harvest");
  assert.ok(Math.abs(w5.lb - (100 + 2 + 1000 / 453.59237)) < 1e-6, 'wet weights added up in pounds, whatever the unit; one with none adds nothing');
  assert.deepEqual(BT2.metrc(h1, mrows, [h5, h1]).list.map(r => r.name), ['F2-7-10032026'], 'the nearer harvest takes it');
  assert.deepEqual(BT2.metrc(h5, [], [h5]), { list: [], lb: null }, 'none read: no pounds');
  assert.equal(BT2.metrc({ site: '25TH', room: '', date: '2026-10-05' }, [mh('F2-1-10052026', 'F', 'F2', '2026-10-05', 1000)], []).list.length, 1, 'a harvest with no room takes any room of its site');
  // a room harvest is one Metrc harvest per strain: the bubble adds up every one of them, so the page reads every Metrc
  // harvest of the timeline's days (b2LoadMetrc), not only those the sheet's batches link to (loadHarvests)
  const mRoom = [mh('F1-2424-10292026', 'F', 'F1', '2026-10-29', 100 * 453.59237), mh('F1-2697-10292026', 'F', 'F1', '2026-10-29', 150 * 453.59237),
    mh('F1-3010-10292026', 'F', 'F1', '2026-10-29', 250 * 453.59237)];
  const hr = { id: 'h:25TH|1|2026-10-29', site: '25TH', room: '1', date: '2026-10-29' };
  assert.equal(Math.round(BT2.metrc(hr, mRoom, [hr]).lb), 500, "every strain's Metrc harvest of the room and day counts");
  assert.equal(Math.round(BT2.metrc(hr, mRoom.slice(1), [hr]).lb), 400, 'one not read: the sum is short, so the page must read them all');
  const b2src = html.slice(html.indexOf('/* ---- Batch V2 (beta'), html.indexOf('/* ---- Batch V2 end ---- */'));
  const b2load = b2src.slice(b2src.indexOf('async function b2LoadMetrc'), b2src.indexOf('function b2Measure'));
  assert.ok(/from\('pipeline_harvests'\)/.test(b2load) && /\.gte\('start_date', from\)/.test(b2load) && /\.lte\('start_date', to\)/.test(b2load) && /\.range\(/.test(b2load),
    "Batch V2 reads every Metrc harvest of the timeline's days, a page of 1,000 at a time");
  assert.ok(!/\.in\('name'/.test(b2load) && !/\bS\.hv\b|loadHarvests\(/.test(b2src), "Batch V2 never sums only the harvests the sheet's batches link to (S.hv, loadHarvests)");
  assert.ok(/BT2\.metrc\(h, B2\.hv\.rows, M\.harvests\)/.test(b2src), 'the bubbles add up the rows of that read');
  assert.ok(/pipeline_harvests_meta/.test(b2load) && /H\.changed !== changed/.test(b2load), 'read again only when the job changed something (or the days grew, or Refresh)');
  assert.ok(!/\b(metrc_id|seen_at|last_modified)\b/.test(b2src.slice(b2src.indexOf('const B2_HV_COLS'), b2src.indexOf('let b2HvLoading'))), 'only the columns the card shows');
  // each Metrc harvest counts once: a harvest with a room before one without (at any distance), then the nearer, the
  // earlier, the lower room
  const h23 = (room, date) => ({ id: `h:23RD|${room}|${date}`, site: '23RD', room, date });
  const s1 = h23('1', '2026-08-03'), s3 = h23('3', '2026-08-03'), s0 = h23('', '2026-08-03');
  const aug = [mh('F1-1-08032026', 'S', 'F1', '2026-08-03', 200 * 453.59237), mh('F3-1-08032026', 'S', 'F3', '2026-08-03', 300 * 453.59237)];
  const all3 = [s1, s3, s0], lbOf = (h, rows, all) => { const w = BT2.metrc(h, rows, all).lb; return w == null ? null : Math.round(w); };
  assert.deepEqual(all3.map(h => lbOf(h, aug, all3)), [200, 300, null], 'a harvest with no room beside RM1 and RM3 the same day takes neither');
  const n1 = h23('1', '2026-08-03'), n0 = h23('', '2026-08-04'), f1aug4 = [mh('F1-1-08042026', 'S', 'F1', '2026-08-04', 100 * 453.59237)];
  assert.deepEqual([n1, n0].map(h => lbOf(h, f1aug4, [n1, n0])), [100, null], 'a harvest with no room a day nearer still leaves it to the one with the room');
  const e0 = h23('', '2026-08-03'), e1 = h23('1', '2026-08-05');
  assert.deepEqual([e0, e1].map(h => lbOf(h, f1aug4, [e0, e1])), [null, 100], 'and so does one a day earlier');
  const noRoom = [mh('X-1-08032026', 'S', null, '2026-08-03', 150 * 453.59237)];
  assert.deepEqual(all3.map(h => lbOf(h, noRoom, all3)), [150, null, null], 'a Metrc harvest with no room: the lower room of the same day, once');
  const sum = rows => all3.reduce((a, h) => a + (lbOf(h, rows, all3) || 0), 0);
  assert.equal(sum([...aug, ...noRoom]), 650, 'every Metrc harvest counted exactly once across the timeline');
  // through build(): a pre-roll code with a site and no room, no trim sheet to place it, beside RM1 and RM3 the same day
  const tbX = BT2.build({ weeks: [], rows: [{ batch_code: 'F1-V-8326-S', strain: 'VOODOO', item: 'FLOWER', harvest_date: '2026-08-03' }, { batch_code: 'F3-SD-8326-S', strain: 'SOUR', item: 'FLOWER', harvest_date: '2026-08-03' },
    { batch_code: 'V-8326-S-5PK', strain: 'VOODOO', item: '5PK', harvest_date: '2026-08-03' }], ev: null, today: '2026-11-13' });
  const tbh = tbX.harvests.filter(h => h.site === '23RD' && h.date === '2026-08-03');
  assert.deepEqual(tbh.map(h => h.room).sort(), ['', '1', '3'], 'a harvest with a site and no room beside RM1 and RM3');
  assert.equal(tbh.reduce((a, h) => a + (lbOf(h, [...aug, ...noRoom], tbX.harvests) || 0), 0), 650, "the page's harvests count each Metrc harvest once (" + tbh.map(h => 'RM' + (h.room || '?')).join(', ') + ')');
  console.log(`batch V2 site lanes: four sites, a harvest + drying + trim on one track, ${M.sites.reduce((a, L) => a + L.units.length, 0)} units packed greedily, bubbles say "H: RM1: 412 lbs", Metrc wet weights per room and day`);

  // Metrc lots (pipeline_flow_lots): pounds left on each trim and the On hand column (Gianni, 2026-11-15)
  // the bubble's second number: flower still at our licenses; ' lbs' goes when it is there, short drops ' left'
  assert.equal(BT2.bubble('T', '3', 114.6, false, false, 15.2), 'T: RM3: 115 · 15 left', 'a trim with pounds left');
  assert.equal(BT2.bubble('T', '3', 114.6, false, false, 0), 'T: RM3: 115 · 0 left', 'all gone says 0 left');
  assert.equal(BT2.bubble('T', '3', 114.6, false, false, 0.3), 'T: RM3: 115 · <1 left', 'under half a pound');
  assert.equal(BT2.bubble('T', '3', 114.6, false, true, 15.2), 'T: RM3: 115 · 15', 'short drops " left"');
  assert.equal(BT2.bubble('T', '3', null, false, false, 15.2), 'T: RM3 · 15 left', 'no first number known');
  assert.equal(BT2.bubble('T', '3', 114.6, false, false, null), 'T: RM3: 115 lbs', 'no lots: as before');
  // the On hand column counts today's amount (left_lb) of each lot from the day it was trimmed (since; a plain row: its
  // first packaging day, else its harvest day), never a worked-out past amount (the critique, 2026-11-15)
  const lotS = { lot_id: '23RD|3|2026-10-07', site: '23RD', room: '3', harvest_date: '2026-10-07', first_packaged: '2026-10-14', left_lb: 80,
    series: [['2026-10-12', 115], ['2026-10-19', 100], ['2026-10-26', 80]] };
  assert.deepEqual(['2026-10-01', '2026-10-13', '2026-10-14', '2026-10-21', '2026-12-01'].map(d => BT2.leftAt(lotS, d)), [0, 0, 80, 80, 80],
    "leftAt: today's left from the first packaging day on, not the worked-out series");
  assert.equal(BT2.leftAt({ row: lotS, since: '2026-10-17' }, '2026-10-16'), 0, "a lot of the timeline enters on its trim's day");
  assert.equal(BT2.leftAt({ row: lotS, since: '2026-10-17' }, '2026-10-17'), 80);
  assert.equal(BT2.leftAt({ harvest_date: '2026-10-07', first_packaged: null, left_lb: 3 }, '2026-10-08'), 3, 'no packaging day: from its harvest day');
  assert.equal(BT2.leftAt({ left_lb: 3 }, '2026-10-21'), 0, 'no day at all: not on hand');
  // the On hand chips for a day: oldest harvest first, 5 lb or more a chip, smaller folded, the total counts every lot,
  // amber past 30 days since first packaged (counted to today), cap turns the last chip into '+N more'
  const oh = [
    { lot_id: '23RD|2|2026-09-01', room: '2', harvest_date: '2026-09-01', first_packaged: '2026-09-13', left_lb: 18.7 },
    { lot_id: '23RD|3|2026-10-07', room: '3', harvest_date: '2026-10-07', first_packaged: '2026-10-18', left_lb: 114.6 },
    { lot_id: '23RD|1|2026-07-25', room: '1', harvest_date: '2026-07-25', first_packaged: '2026-08-05', left_lb: 3.8 },
    { lot_id: '23RD|3|2026-08-03', room: '3', harvest_date: '2026-08-03', first_packaged: '2026-08-21', left_lb: 4.99 },
    { lot_id: '23RD|2|2026-07-03', room: '2', harvest_date: '2026-07-03', first_packaged: '2026-07-15', left_lb: 5 },
    { lot_id: '23RD|1|2026-06-07', room: '1', harvest_date: '2026-06-07', first_packaged: '2026-06-19', left_lb: 0.02 },
  ];
  const r1 = BT2.onHand(oh, '2026-11-15', { today: '2026-11-15' });
  assert.deepEqual(r1.chips.map(BT2.chipText), ['RM2 7/3 · 5 lb', 'RM2 9/1 · 19 lb', 'RM3 10/7 · 115 lb', '+2 small · 9 lb'],
    'oldest first; exactly 5 lb is a chip, 4.99 folds; a lot with 0.02 lb is not on hand');
  assert.equal(Math.round(r1.total * 10) / 10, 147.1, 'the total counts the small lots too');
  assert.equal(r1.n, 5);
  assert.deepEqual(r1.chips.filter(c => c.kind === 'lot').map(c => c.old), [true, true, false], 'amber: first packaged more than 30 days before today');
  const r2 = BT2.onHand(oh, '2026-11-15', { cap: 2, today: '2026-11-15' });
  assert.deepEqual(r2.chips.map(BT2.chipText), ['RM2 7/3 · 5 lb', '+4 more · 142 lb'], 'past the cap: "+N more" counts the lots it holds');
  assert.equal(BT2.onHand(oh, '2026-11-15', { cap: 0 }).chips.length, 0, 'no room: the total only');
  const r3 = BT2.onHand(oh, '2026-10-13', { today: '2026-11-15' });
  assert.deepEqual(r3.chips.map(BT2.chipText), ['RM2 7/3 · 5 lb', 'RM2 9/1 · 19 lb', '+2 small · 9 lb'], 'a lot packaged after the day is not in the column yet; the others at today\'s amounts');
  assert.notEqual(r3.sig, r1.sig, 'a different set draws again');
  assert.equal(BT2.onHand(oh, '2026-10-12', { today: '2026-11-15' }).sig, r3.sig, 'the same set: no redraw');
  assert.deepEqual(r3.chips.filter(c => c.kind === 'lot').map(c => c.days), [123, 63], 'days since first packaged, to today');
  assert.deepEqual(BT2.onHand(oh.map(row => ({ row })), '2026-11-15', { today: '2026-11-15' }).chips.map(BT2.chipText), r1.chips.map(BT2.chipText), 'wrapped lots read the same');
  // a lane whose only stock is a third of a pound says "<1 lb", as its chip does (not "0 lb" over "1 lot")
  const tiny = BT2.onHand([{ lot_id: '23RD|1|2025-12-02', room: '1', harvest_date: '2025-12-02', first_packaged: '2025-12-15', left_lb: 0.3 }], '2026-01-05', { today: '2026-01-12' });
  assert.deepEqual([BT2.lbTxt(tiny.total), tiny.n, tiny.chips.map(BT2.chipText)], ['<1', 1, ['+1 small · <1 lb']]);
  assert.equal(BT2.lbTxt(0), '0');
  // build(): lots and Metrc harvests as a third source, merged with the sheets by site + room + day (within 2 days)
  const flowLot = (id, strain, fp, pk, left, extra) => {
    const [site, room, harvest_date] = id.split('|');
    return Object.assign({ lot_id: id, site, room, harvest_date, strains: [{ name: strain }], first_packaged: fp, packaged_flower_lb: pk, left_lb: left, left_trim_lb: 0, confidence: 'good', series: [] }, extra || {});
  };
  const L1 = flowLot('23RD|3|2026-10-08', 'TideBanger', '2026-10-18', 114.6, 15.2);                 // the sheet's 10/7 harvest, a day off
  const L2 = flowLot('23RD|1|2026-10-07', 'Riptide', '2026-10-19', 50, 0, { confidence: 'partial' }); // no harvest, no trim: Metrc's
  const L3 = flowLot('OLYMPIC|1|2026-10-10', 'Black Light', '2026-10-22', 130, 63.6);                // the trim sheet names room 2
  const fRow = (name, site, room, day, g, strain) => ({ license: 'L-' + site, name, site, room, start_date: day, wet_weight: g, unit: 'Grams', strain });
  const fRows = [fRow('F3-TB-10072026', 'S', 'F3', '2026-10-07', 300000, 'TideBanger'), fRow('F3-SmoZang-010626', 'F', null, '2026-01-06', 90000, null),
    fRow('F2-X-12012025', 'S', 'F2', '2025-12-01', 1000, null)];
  const evF = TRIMY.events([tr('S', '23RD', '3', 'Oct 17', '2026-10-17', '2026-10-17', 40, 'Tidebanger', 40000, 12000),
    tr('O', 'OLYMPIC', '2', 'Oct 20', '2026-10-20', '2026-10-20', 40, 'Black Light', 50000, 10000)]);
  const wkF = [{ days: [{ date: '2026-10-07', items: [hvL('23RD', '3', 'HARVEST @ 23RD- ROOM 3')] }] }];
  const MF = BT2.build({ weeks: wkF, rows: [], ev: evF, today: '2026-11-15', lots: [L1, L2, L3], metrc: fRows });
  const hk = MF.harvests.map(h => `${h.site}|${h.room}|${h.date}`);
  assert.equal(new Set(hk).size, hk.length, 'one harvest per site, room and day');
  assert.deepEqual(hk.sort(), ['23RD|1|2026-10-07', '23RD|3|2026-10-07', '25TH|3|2026-01-06', 'OLYMPIC|1|2026-10-10'],
    "lots join the sheet's harvest within 2 days; a Metrc harvest's room from its name; nothing before 2026 from the Metrc read");
  const h3 = MF.harvests.find(h => h.id === 'h:23RD|3|2026-10-07');
  assert.deepEqual([h3.plan.length, h3.lots.map(L => L.lot_id), h3.mdays], [1, ['23RD|3|2026-10-08'], ['2026-10-07']], 'the sheet, the lot and the Metrc harvest are one');
  const tOf = id => MF.trims.find(t => t.id === (MF.lots.find(l => l.id === id) || {}).tid);
  const t1 = tOf('23RD|3|2026-10-08'), f1 = BT2.trimFlow(t1);
  assert.deepEqual([t1.id, t1.done, f1.pk, f1.left, f1.partial], ['t:23RD|3|2026-10-17', true, 114.6, 15.2, false], 'the lot rides its trim');
  assert.equal(BT2.bubble('T', t1.room, t1.lb, false, false, f1.left), 'T: RM3: 115 · 15 left', "first number: the trim sheet's bigs + littles");
  const t2 = tOf('23RD|1|2026-10-07');
  assert.deepEqual([t2.id, t2.done, t2.metrc, BT2.trimFlow(t2).partial], ['t:23RD|1|2026-10-19|metrc', true, true, true], "no trim: Metrc's first packaging day; partial carried");
  const t3 = tOf('OLYMPIC|1|2026-10-10');
  assert.deepEqual([t3.id, t3.roomMetrc], ['t:OLYMPIC|2|2026-10-20', '1'], 'no trim in its room: the unclaimed trim of its site that lists its strain');
  assert.equal(MF.drying.find(d => d.to === t3.id).from, 'h:OLYMPIC|1|2026-10-10');
  // lots alone (no sheet) and the same day's Metrc harvest: still one harvest
  const ML = BT2.build({ weeks: [], rows: [], ev: null, today: '2026-11-15', lots: [L1], metrc: [fRows[0]] });
  assert.deepEqual(ML.harvests.map(h => h.id), ['h:23RD|3|2026-10-08'], 'a Metrc harvest a day before its lot joins it');
  assert.equal(BT2.build({ weeks: wkF, rows: [], ev: evF, today: '2026-11-15' }).harvests.length, 1, 'no lots: as before');
  // each lot of the timeline enters the column on its trim's first day
  assert.equal(MF.lots.find(l => l.id === '23RD|3|2026-10-08').since, '2026-10-17', "a lot's day is its trim's");
  // voided (archived) or zero-weight Metrc harvests are no harvest: no phantom "H: RM3" beside the real RM2 (23rd, 1/8/26)
  const ph = [fRow('F2-TP-01082026', 'S', 'F2', '2026-01-08', 398700, 'Tea Party'), fRow('F3-TP-01082026', 'S', null, '2026-01-08', 0, null),
    Object.assign(fRow('F3-ZB-01082026', 'S', null, '2026-01-08', 5000, null), { archived_date: '2026-01-13' })];
  const MP = BT2.build({ weeks: [], rows: [], ev: null, today: '2026-11-15', metrc: ph });
  assert.deepEqual(MP.harvests.map(h => h.id), ['h:23RD|2|2026-01-08'], 'only the real harvest');
  assert.deepEqual(BT2.metrc({ id: 'h', site: '23RD', room: '', date: '2026-01-08' }, ph, null).list.map(r => r.name), ['F2-TP-01082026', 'F3-TP-01082026'], "a voided harvest isn't listed");
  assert.ok(/archived_date/.test(b2src.slice(b2src.indexOf('const B2_HV_COLS'), b2src.indexOf('const B2_HV_COLS') + 200)), 'the page reads archived_date');
  // one Metrc harvest of several strains ("A / B / C") is each strain: Olympic 7/23 dries to its 8/2 tab (the sheet planned
  // it as room 2, the tab says room 1), not to a made-up Metrc trim
  const LO = flowLot('OLYMPIC|2|2026-07-23', 'Dark Matter / Tea Party / British Delight / Black Light / Smoothie', '2026-08-10', 0, 0, { packaged_trim_lb: 34.7 });
  const evO = TRIMY.events([tr('O', 'OLYMPIC', '1', 'Aug 2', '2026-08-02', '2026-08-02', 40, 'Black Light', 50000, 10000)]);
  const MO = BT2.build({ weeks: [], rows: [], ev: evO, today: '2026-11-15', lots: [LO] });
  assert.ok(MO.harvests[0].strains.includes('BLACK LIGHT') && MO.harvests[0].strains.length === 5, 'the strains are split');
  assert.deepEqual([MO.harvests[0].trim, MO.trims.length, MO.trims.some(t => t.metrc)], ['t:OLYMPIC|1|2026-08-02', 1, false], 'the real tab, and no second trim');
  // when the strains can't tell, the plan's room links a cross-room tab
  const evN = TRIMY.events([tr('O', 'OLYMPIC', '1', 'Aug 2', '2026-08-02', '2026-08-02', 40, '', 50000, 10000)]);
  const wkO = [{ days: [{ date: '2026-08-02', items: [{ type: 'trim', site: 'OLYMPIC', room: '2', title: 'TRIM - OLYMPIC ROOM 2', strains: [] }] }] }];
  const MN = BT2.build({ weeks: wkO, rows: [], ev: evN, today: '2026-11-15', lots: [Object.assign({}, LO, { strains: [] })] });
  assert.equal(MN.harvests[0].trim, 't:OLYMPIC|1|2026-08-02', "the plan said room 2: the tab is that harvest's");
  // no packaging day known: no made-up Metrc trim
  const M0 = BT2.build({ weeks: [], rows: [], ev: null, today: '2026-11-15', lots: [flowLot('23RD|1|2025-12-02', 'Tide', null, 0, 0)] });
  assert.deepEqual([M0.harvests.length, M0.trims.length], [1, 0], 'no first packaging day: a harvest only');
  // a Metrc-made trim is a packaging day in the cards, not a trim with "days drying"
  const hvCard = b2src.slice(b2src.indexOf('function b2HarvestHTML'), b2src.indexOf('function b2FlowHTML'));
  assert.ok(/t\.metrc \? b2Row\('First packaged in Metrc'/.test(hvCard), "the harvest card says when Metrc first packaged it");
  assert.ok(/t\.metrc \? 'before Metrc first packaged it' : 'drying'/.test(b2src.slice(b2src.indexOf('function b2TrimHTML'))), "the trim card too");
  // the page: reads the lots like the Metrc harvests (meta first, rows only when changed_at moves), the column follows the
  // scroll a frame at a time and redraws only a changed set, Go to date allows for it, pounds only
  const b2flow = b2src.slice(b2src.indexOf('async function b2LoadFlow'), b2src.indexOf('function b2Measure'));
  assert.ok(/from\('pipeline_flow_meta'\)/.test(b2flow) && /F\.changed !== changed/.test(b2flow) && /from\('pipeline_flow_lots'\)/.test(b2flow) && /\.range\(/.test(b2flow),
    'Batch V2 reads pipeline_flow_lots again only when pipeline_flow_meta.changed_at moves (or Refresh)');
  assert.ok(/does not exist\|schema cache/.test(b2flow), 'before the table exists the page keeps working');
  assert.ok(!/price|dollar|revenue|\$\{?\s*usd|amount_usd/i.test(b2src), 'Batch V2 shows pounds and units only, never dollars');
  for (const re of [/b2LoadMetrc\(true\); b2LoadFlow\(true\); \}/, /b2LoadMetrc\(false\); b2LoadFlow\(false\); \}/]) assert.ok(re.test(html), 'polls and Refresh read the lots too');
  console.log(`batch V2 Metrc lots: a third harvest source with no duplicate room-days, trims read "T: RM3: 115 · 15 left", the On hand column folds lots under 5 lb, caps with "+N more", amber after 30 days`);

  // testing bubbles (Gianni, 2026-11-15: "bubbles for when stuff is sent for testing and when we receive the testing
  // results back"): one Test and one COA per send, a flower send on its lot's track, pre-rolls on their own, vapes off
  {
    const LT = { n: 30, sent: 6, sent90: 7, nColl: 30, coll: 5 };
    const lab = (uid, o) => Object.assign({ metrc_uid: uid, sample_id: '', sent_date: null, collected: null, completed: null, result: null, product_type: 'Bulk Flower' }, o);
    const LA = flowLot('25TH|1|2026-10-29', 'TideBanger', '2026-11-06', 120, 100, { metrc_harvests: ['F1-TB-10292026', 'F1-AN-10292026'] });
    const LBt = flowLot('23RD|2|2026-10-07', 'Riptide', '2026-10-18', 100, 40, { metrc_harvests: ['F2-RT-10072026'] });
    const LC = flowLot('15TH|A|2026-05-25', 'Tea Party', '2026-06-05', 50, 0, { metrc_harvests: ['A-TP-05252026'] });
    const mrowsL = [fRow('F1-TB-10292026', 'F', 'F1', '2026-10-29', 90000, 'TideBanger'), fRow('F2-RT-10072026', 'S', 'F2', '2026-10-07', 90000, 'Riptide'),
      fRow('A-TP-05252026', 'I', 'A', '2026-05-25', 90000, 'Tea Party')];   // licenses L-F, L-S, L-I
    const ln = (n, l) => ({ name: n, license: l });
    const links = new Map([['U1', [ln('F1-TB-10292026', 'L-F')]], ['U2', [ln('F1-AN-10292026', 'L-F')]], ['U3', [ln('F2-RT-10072026', 'L-S')]], ['U4', [ln('F2-RT-10072026', 'L-S')]],
      ['U5', [ln('F2-RT-10072026', 'L-S')]], ['U6', [ln('F2-RT-10072026', 'L-S'), ln('F1-TB-10292026', 'L-F')]], ['U8', [ln('A-TP-05252026', 'L-I')]], ['U9', [ln('A-TP-05252026', 'L-I')]]]);
    const labsL = [lab('U1', { sent_date: '2026-11-12' }), lab('U2', { sent_date: '2026-11-12' }),
      lab('U3', { sent_date: '2026-10-27', collected: '2026-10-28', completed: '2026-11-02', result: 'Pass', sample_id: '2610EXL9180.1' }),
      lab('U4', { sent_date: '2026-10-27', collected: '2026-10-28', completed: '2026-11-03', result: 'Fail', sample_id: '2610EXL9180.2' }),
      lab('U5', { product_type: 'Preroll', collected: '2026-10-20', completed: '2026-10-26', result: 'Pass' }),
      lab('U6', { product_type: 'Preroll', collected: '2026-10-20', completed: '2026-10-26', result: 'Pass' }),
      lab('U7', { product_type: 'Vape', collected: '2026-11-09', completed: '2026-11-13', result: 'Pass' }),
      lab('U8', { product_type: null, sent_date: '2026-06-10' }), lab('U9', { product_type: null, sent_date: '2026-06-22' })];
    const rowsL = [{ metrc_uid: 'U5', batch_code: 'RT-10726-F-5PK', strain: 'Riptide', item: '5PK', harvest_date: '2026-10-07' },
      { metrc_uid: 'U6', batch_code: 'BL-10726-F-1', strain: 'Blend', item: '1G Preroll', harvest_date: '2026-10-07' },
      { metrc_uid: 'U8', batch_code: 'FA-TP-52526-I', strain: 'Tea Party', item: 'FLOWER', harvest_date: '2026-05-25', status: 'DONE', finished: true },
      { metrc_uid: 'U9', batch_code: 'FA-TQ-52526-I', strain: 'Tea Party', item: 'FLOWER', harvest_date: '2026-05-25', status: 'WAITING FOR COA' },
      { metrc_uid: 'U10', batch_code: 'F1-TB-91526-F', strain: 'Tidebanger', item: 'FLOWER', harvest_date: '2026-09-15', test_date: '2026-10-01', coa_date: '2026-10-06', thc: 30.1 }];
    const MLab = BT2.build({ weeks: [], rows: rowsL, ev: null, today: '2026-11-15', lots: [LA, LBt, LC], metrc: mrowsL, labs: labsL, links, turn: LT });
    const G = f => MLab.labs.groups.find(f), has = u => g => g.items.some(i => i.uid === u);
    const unitOf = id => MLab.sites.flatMap(L => L.units).find(u => u.id === id);
    // a flower send still out rides its lot: one Test, one COA due on the expected day (9 in 10 a day later)
    const g1 = G(has('U1'));
    assert.deepEqual([g1.hid, g1.own, g1.n, g1.sent, g1.sentFrom, g1.state, g1.at, g1.exp.p90], ['h:25TH|1|2026-10-29', false, 2, '2026-11-12', 'sent', 'due', '2026-11-18', '2026-11-19'],
      "two samples of one lot sent the same day are one send, on that lot's harvest (Metrc lineage, the name at its license's site)");
    assert.equal(unitOf('h:25TH|1|2026-10-29').end, '2026-11-18', "the lot's unit runs to its COA");
    assert.deepEqual(unitOf('h:25TH|1|2026-10-29').ev.map(g => g.id), [g1.id]);
    assert.deepEqual([BT2.labBubble('s', g1), BT2.labBubble('c', g1), BT2.labBubble('s', g1, true), BT2.labBubble('c', g1, true)], ['Test: RM1', 'COA: RM1', 'Test', 'COA']);
    // results on two days: one COA, on the last; the lab's Collected day is the send, not the manifest
    const g3 = G(has('U3'));
    assert.deepEqual([g3.sent, g3.sentFrom, g3.at, g3.state, g3.nFail, g3.warn, g3.orders], ['2026-10-28', 'collected', '2026-11-03', 'back', 1, true, ['2610EXL9180']]);
    assert.equal(g3.items.length, 2, 'both batches in one send');
    assert.deepEqual([BT2.labBubble('c', g3), BT2.labBubble('c', g3, true)], ['COA: RM2 · 1 fail', 'COA · 1 fail'], 'a fail says so, in words');
    // pre-rolls: a unit of their own, in the lane Metrc's lineage gives (the code's site among several)
    const g5 = G(has('U5'));
    assert.deepEqual([g5.site, g5.own, g5.kind], ['23RD', true, 'preroll'], 'lineage wins over the code (RT-10726-F-5PK reads 25th)');
    assert.equal(g5.items[0].codeSite, '25TH', "the card can say the code's site");
    assert.deepEqual([BT2.labBubble('s', g5), BT2.labBubble('s', g5, true), BT2.labBubble('c', g5, true)], ['Test: Pre-rolls', 'Test: PR', 'COA: PR']);
    assert.equal(G(has('U6')).site, '25TH', "a blend of two sites: the code's site, one of them");
    assert.deepEqual(G(has('U6')).items[0].srcs.map(s => s.hid).sort(), ['h:23RD|2|2026-10-07', 'h:25TH|1|2026-10-29'], 'its source harvests, for the card');
    assert.ok(unitOf(g5.id) && !unitOf(g5.id).h && !unitOf(g5.id).t, 'a pre-roll send is a unit with no harvest or trim');
    // vapes stay off Batch V2; the four lanes stay
    assert.deepEqual(MLab.labs.loose.filter(x => x.why === 'vape').map(x => x.item.uid), ['U7']);
    assert.ok(!G(has('U7')));
    assert.deepEqual(MLab.sites.map(L => L.site), ['23RD', '25TH', '15TH', 'OLYMPIC']);
    // gone quiet: sent more than 30 days ago with nothing back. Done on the sheet: a plain Test; still waiting: amber "no COA"
    const g8 = G(has('U8')), g9 = G(has('U9'));
    assert.deepEqual([g8.state, g8.at, g8.stale, g8.quietOk, BT2.labBubble('s', g8)], ['quiet', '', false, true, 'Test: RMA']);
    assert.deepEqual([g9.state, g9.stale, BT2.labBubble('s', g9), BT2.labBubble('s', g9, true)], ['quiet', true, 'Test: RMA · no COA', 'Test · no COA']);
    assert.ok([g8, g9].every(g => g.hid === 'h:15TH|A|2026-05-25' && !g.own), '6/10 and 6/22 are within 21 days of the lot: on its track');
    const MQ = BT2.build({ weeks: [], rows: [], ev: null, today: '2026-11-15', lots: [LC], metrc: mrowsL, links: new Map([['U12', [ln('A-TP-05252026', 'L-I')]]]), turn: LT,
      labs: [lab('U12', { sent_date: '2026-06-22' })] });
    assert.deepEqual(['state', 'stale', 'quietOk', 'hid'].map(k => MQ.labs.groups[0][k]), ['quiet', false, false, 'h:15TH|A|2026-05-25'],
      "no sheet row (the reader leaves out batches finished more than 120 days ago): placed by lineage, never amber");
    assert.equal(MLab.labs.first, '2026-06-10', 'the earliest send, for "read from" on older trims');
    assert.deepEqual([MLab.labs.out.n, MLab.labs.out.late, MLab.labs.out.from, MLab.labs.out.to], [2, 0, '2026-11-18', '2026-11-18'], 'the sentence: 2 samples at the lab');
    // signed out: the sheet's TEST DATE and COA RETURN DATE only, placed by the sheet row
    const MS = BT2.build({ weeks: [], rows: rowsL, ev: null, today: '2026-11-15', labs: [], links: null, turn: null });
    assert.equal(MS.labs.groups.length, 1);
    const gs = MS.labs.groups[0];
    assert.deepEqual([gs.sent, gs.sentFrom, gs.at, gs.backFrom, gs.state, gs.hid, gs.items[0].result], ['2026-10-01', 'sheet', '2026-10-06', 'sheet', 'back', 'h:25TH|1|2026-09-15', 'Pass']);
    assert.equal(BT2.labBubble('c', gs), 'COA: RM1');
    // sends of one lot: within 2 days one send; later ones ride the track until one goes more than 21 days after it
    const LD = flowLot('23RD|1|2026-09-01', 'Tide', '2026-09-12', 100, 10, { metrc_harvests: ['F1-TD-09012026'] });
    const vl = new Map(['V1', 'V2', 'V3', 'V4'].map(u => [u, [ln('F1-TD-09012026', 'L-S')]]));
    const MD = BT2.build({ weeks: [], rows: [], ev: null, today: '2026-11-15', lots: [LD], metrc: [fRow('F1-TD-09012026', 'S', 'F1', '2026-09-01', 90000, 'Tide')], links: vl, turn: LT,
      labs: [lab('V1', { collected: '2026-09-15', completed: '2026-09-20', result: 'Pass' }), lab('V2', { collected: '2026-09-16', completed: '2026-09-20', result: 'Pass' }),
        lab('V3', { collected: '2026-09-29', completed: '2026-10-04', result: 'Pass' }), lab('V4', { collected: '2026-11-02' })] });
    assert.deepEqual(MD.labs.groups.map(g => [g.sent, g.own, g.n]), [['2026-09-15', false, 2], ['2026-09-29', false, 1], ['2026-11-02', true, 1]]);
    assert.equal(MD.sites.flatMap(L => L.units).find(u => u.id === 'h:23RD|1|2026-09-01').end, '2026-10-04');
    const g4 = MD.labs.groups[2], u4 = MD.sites.find(L => L.site === '23RD').units.find(u => u.id === g4.id);
    assert.ok(u4 && !u4.h && u4.ev[0] === g4, 'a send 29 days after its lot is a unit of its own, in the same lane');
    assert.deepEqual([BT2.labBubble('s', g4), BT2.labBubble('s', g4, true)], ['Test: RM1', 'Test: RM1'], 'which keeps its room');
    assert.deepEqual([g4.state, g4.at, g4.exp.over, BT2.labBubble('c', g4)], ['late', '2026-11-15', 8, 'COA: RM1 · late'], 'collected basis, 8 days over: late, drawn on today');
    // past the usual day, not yet past the 9-in-10 day: waiting, on today, not amber
    const MW = BT2.build({ weeks: [], rows: [], ev: null, today: '2026-11-15', lots: [flowLot('15TH|B|2026-10-20', 'Tide', '2026-10-30', 50, 50, { metrc_harvests: ['B-TD-10202026'] })],
      metrc: [fRow('B-TD-10202026', 'I', 'B', '2026-10-20', 90000, 'Tide')], links: new Map([['W1', [ln('B-TD-10202026', 'L-I')]]]), turn: LT, labs: [lab('W1', { sent_date: '2026-11-08' })] });
    assert.deepEqual(['state', 'at', 'warn'].map(k => MW.labs.groups[0][k]), ['wait', '2026-11-15', false]);
    // no labs: nothing changes
    const M0l = BT2.build({ weeks, rows, ev, today: '2026-11-13', spread: 0.12, labs: [], links: null });
    const uj = X => X.sites.map(L => L.units.map(u => [u.id, u.start, u.end]));
    assert.deepEqual(uj(M0l), uj(M), 'no lab results: the same units');
    assert.ok(M.sites.every(L => L.units.every(u => u.ev.length === 0)) && M.labs.groups.length === 0);
    // the give-way rule (tw: 7px a character): a bubble runs into the next one's day only as far as the next can't move
    const tw7 = s => s.length * 7;
    const R1 = BT2.row([{ k: 't', x: 322, min: 60, full: 'T: RM3: 115 · 15 left', short: 'T: RM3: 115 · 15', fixed: true }, { k: 's', x: 418, min: 28, full: 'Test', short: 'Test' }], tw7, { GAP: 6 });
    assert.deepEqual(R1.items.map(b => [b.x, b.w, b.text]), [[322, 147, 'T: RM3: 115 · 15 left'], [475, 28, 'Test']], 'a trim keeps its words; the Test after it moves on, never cuts it');
    const R2 = BT2.row([{ k: 'h', x: 100, min: 28, full: 'H: RM2: 756 lbs', short: 'H: RM2: 756' }, { k: 't', x: 190, min: 60, full: 'T: RM2', fixed: true }], tw7, { GAP: 6 });
    assert.deepEqual(R2.items.map(b => [b.x, b.w, b.text]), [[100, 77, 'H: RM2: 756'], [190, 60, 'T: RM2']], "a harvest before its trim: short words when they fit (the harvest's rule)");
    const R3 = BT2.row([{ k: 'h', x: 100, min: 28, full: 'H: RM2: 756 lbs', short: 'H: RM2: 756' }, { k: 't', x: 150, min: 60, full: 'T: RM2', fixed: true }], tw7, { GAP: 6 });
    assert.deepEqual(R3.items.map(b => [b.x, b.w]), [[100, 44], [150, 60]], 'else cut where the trim starts');
    const R4 = BT2.row([{ k: 't', x: 322, min: 92, full: 'T: RM2', fixed: true }, { k: 's', x: 354, min: 28, full: 'Test' }], tw7, { GAP: 6 });
    assert.deepEqual(R4.items.map(b => b.x), [322, 420], 'a Test inside a trim\'s days moves past it');
    const R5 = BT2.row([{ k: 'c', x: 10, min: 28, full: 'COA: RM1 · 1 fail', short: 'COA · 1 fail' }], tw7, { GAP: 6 });
    assert.deepEqual([R5.items[0].w, R5.a, R5.b], [119, 10, 135], 'nothing after it: as wide as its words');
    assert.deepEqual(BT2.row([], tw7, { GAP: 6 }), { items: [], a: 0, b: 0 });
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 200; n++) {
      let x = 0; const bs = [];
      for (let i = 0; i < 2 + Math.floor(rnd() * 5); i++) { x += Math.floor(rnd() * 120); bs.push({ x, min: 28, full: 'x'.repeat(2 + Math.floor(rnd() * 20)), short: 'y', fixed: rnd() < 0.4 }); }
      const R = BT2.row(bs, tw7, { GAP: 6 });
      R.items.forEach((b, i) => { if (i) assert.ok(R.items[i - 1].x + R.items[i - 1].w + 6 <= b.x, 'never overlapping'); assert.ok(b.x >= bs[i].x, 'never before its day'); });
    }
    // the words: never a bare number (on Batch V2 a number means pounds)
    const wg = o => Object.assign({ kind: 'flower', room: '1', own: false, stale: false, nFail: 0, state: 'back' }, o);
    const words = [wg({}), wg({ stale: true }), wg({ nFail: 1 }), wg({ state: 'late' }), wg({ state: 'late', nFail: 1 }), wg({ room: '' }), wg({ own: true }), wg({ kind: 'preroll', own: true, nFail: 2 })]
      .flatMap(g => ['s', 'c'].flatMap(k => [BT2.labBubble(k, g), BT2.labBubble(k, g, true)]));
    assert.deepEqual(words, ['Test: RM1', 'Test', 'COA: RM1', 'COA', 'Test: RM1 · no COA', 'Test · no COA', 'COA: RM1', 'COA', 'Test: RM1', 'Test', 'COA: RM1 · 1 fail', 'COA · 1 fail',
      'Test: RM1', 'Test', 'COA: RM1 · late', 'COA · late', 'Test: RM1', 'Test', 'COA: RM1 · 1 fail · late', 'COA · 1 fail · late', 'Test: RM?', 'Test', 'COA: RM?', 'COA',
      'Test: RM1', 'Test: RM1', 'COA: RM1', 'COA: RM1', 'Test: Pre-rolls', 'Test: PR', 'COA: Pre-rolls · 2 fail', 'COA: PR · 2 fail']);
    assert.ok(words.every(w => !/(^|: )\d/.test(w)), 'never a bare number');

    // review fixes (2026-11-15). A retest: the lab job keeps a tag's newest manifest beside its newest COA, so a sent_date
    // after the COA's day is a new sample at the lab: its own send, still out, and the earlier one keeps its result
    const reL = labsL.map(x => x.metrc_uid === 'U4' ? Object.assign({}, x, { sent_date: '2026-11-10' }) : x);
    const MR = BT2.build({ weeks: [], rows: rowsL, ev: null, today: '2026-11-15', lots: [LA, LBt, LC], metrc: mrowsL, labs: reL, links, turn: LT });
    const gOld = MR.labs.groups.find(has('U3')), gNew = MR.labs.groups.find(g => g.items.some(i => i.uid === 'U4' && i.resend));
    assert.deepEqual([gOld.n, gOld.nFail, gOld.state, gOld.at], [2, 1, 'back', '2026-11-03'], 'the earlier sample keeps its failed COA on its send');
    assert.equal(gOld.items.find(i => i.uid === 'U4').resent, '2026-11-10');
    assert.deepEqual([gNew.sent, gNew.sentFrom, gNew.state, gNew.at, gNew.nOut, gNew.hid, gNew.own, gNew.orders], ['2026-11-10', 'sent', 'due', '2026-11-16', 1, 'h:23RD|2|2026-10-07', false, []],
      'the resend is a send of its own on the same lot, at the lab, its COA projected (not on the earlier order)');
    assert.deepEqual(gNew.items[0].resend, { back: '2026-11-03', result: 'Fail' });
    assert.deepEqual([MR.labs.out.n, MR.labs.out.due], [3, 3], 'the sentence counts it at the lab');
    assert.deepEqual(MR.sites.find(L => L.site === '23RD').units.find(u => u.id === 'h:23RD|2|2026-10-07').ev.map(g => g.sent), ['2026-10-28', '2026-11-10'], 'both sends ride the lot, in order');
    // the same, with the sheet's TEST DATE retyped to the new day (the COA RETURN DATE still the earlier one's)
    const reRow = rowsL.concat([{ metrc_uid: 'U4', batch_code: 'F2-RT-10726-S', strain: 'Riptide', item: 'FLOWER', harvest_date: '2026-10-07', status: 'FAILED TESTING', test_date: '2026-11-10', coa_date: '2026-11-03' }]);
    const MR2 = BT2.build({ weeks: [], rows: reRow, ev: null, today: '2026-11-15', lots: [LA, LBt, LC], metrc: mrowsL, labs: labsL, links, turn: LT });
    const u4r = MR2.labs.items.filter(i => i.uid === 'U4');
    assert.deepEqual(u4r.map(i => [i.sent, i.sentFrom, i.back, i.result, i.out]), [['2026-10-28', 'collected', '2026-11-03', 'Fail', false], ['2026-11-10', 'sheet', '', '', true]],
      'a TEST DATE after the COA RETURN DATE is a new sample too');
    // once the retest's COA is in, one sample again
    const MR3 = BT2.build({ weeks: [], rows: [], ev: null, today: '2026-11-17', lots: [LBt], metrc: mrowsL, links, turn: LT,
      labs: [lab('U4', { sent_date: '2026-11-10', collected: '2026-11-10', completed: '2026-11-16', result: 'Pass' })] });
    assert.deepEqual(MR3.labs.items.map(i => [i.sent, i.back, !!i.resend]), [['2026-11-10', '2026-11-16', false]]);
    // a COA RETURN DATE typed ahead isn't a result: still at the lab, its COA still dashed purple (the Batches track: Planned)
    const ahead = n => rowsL.concat(['U1', 'U2'].slice(0, n).map(u => ({ metrc_uid: u, batch_code: 'F1-TB-102926-F', strain: 'TideBanger', item: 'FLOWER', harvest_date: '2026-10-29', coa_date: '2026-11-19' })));
    for (const n of [1, 2]) {
      const MA = BT2.build({ weeks: [], rows: ahead(n), ev: null, today: '2026-11-15', lots: [LA, LBt, LC], metrc: mrowsL, labs: labsL, links, turn: LT });
      const gA = MA.labs.groups.find(has('U1'));
      assert.deepEqual([gA.nBack, gA.nOut, gA.state, gA.at, BT2.labClass('c', gA), MA.labs.out.n], [0, 2, 'due', '2026-11-18', 'b2-lc plan fut', 2], `${n} COA RETURN DATE typed ahead`);
      assert.equal(gA.items.find(i => i.uid === 'U1').coaAhead, '2026-11-19', 'the card can say the sheet plans it');
    }
    // a sheet day that can't be the batch's (a year typed wrong): left out, the lab's day used, the timeline unchanged
    const typo = (td, cd) => rowsL.concat([{ metrc_uid: 'U3', batch_code: 'F2-RT-10726-S', strain: 'Riptide', item: 'FLOWER', harvest_date: '2026-10-07', test_date: td, coa_date: cd }]);
    const MY = BT2.build({ weeks: [], rows: typo('2025-10-28', '2025-11-03'), ev: null, today: '2026-11-15', lots: [LA, LBt, LC], metrc: mrowsL, labs: labsL, links, turn: LT });
    const gY = MY.labs.groups.find(has('U3')), iY = gY.items.find(i => i.uid === 'U3');
    assert.deepEqual([gY.hid, gY.own, gY.sent, gY.at, iY.sentFrom, iY.backFrom], ['h:23RD|2|2026-10-07', false, '2026-10-28', '2026-11-03', 'collected', 'lab'], 'a year behind: the lab\'s days');
    assert.deepEqual(iY.bad.map(b => [b.col, b.day, b.why, b.floor]), [['test_date', '2025-10-28', 'before', '2026-10-07'], ['coa_date', '2025-11-03', 'before', '2026-10-07']]);
    assert.deepEqual([MY.from, MY.to], [MLab.from, MLab.to], 'the timeline doesn\'t stretch back a year');
    const MY2 = BT2.build({ weeks: [], rows: typo('2027-11-12', '2026-11-02'), ev: null, today: '2026-11-15', lots: [LA, LBt, LC], metrc: mrowsL, labs: labsL, links, turn: LT });
    const iY2 = MY2.labs.groups.find(has('U3')).items.find(i => i.uid === 'U3');
    assert.deepEqual([iY2.sent, iY2.plan, iY2.bad.map(b => b.why), MY2.to], ['2026-10-28', false, ['ahead'], MLab.to], 'a year ahead: not a planned send, no stretch');
    const MY3 = BT2.build({ weeks: [], rows: [{ metrc_uid: 'U20', batch_code: 'F2-RT-10726-S', strain: 'Riptide', item: 'FLOWER', harvest_date: '2026-10-07', test_date: '2025-10-28' }],
      ev: null, today: '2026-11-15', labs: [], links: null, turn: null });
    assert.deepEqual([MY3.labs.groups.length, MY3.labs.loose.map(x => [x.why, x.item.hid])], [0, [['baddate', 'h:23RD|2|2026-10-07']]], "nothing else to go by: not drawn, the lot's card says why");
    // partly back: the rest has no results after 30 days and the sheet still waits. The flag goes on the COA, never a
    // plain COA beside a Test that says "no COA"
    const LP = flowLot('23RD|1|2026-09-01', 'Tide', '2026-09-12', 100, 10, { metrc_harvests: ['F1-TD-09012026'] });
    const pl = new Map(['A1', 'A2', 'A3'].map(u => [u, [ln('F1-TD-09012026', 'L-S')]]));
    const MP = BT2.build({ weeks: [], ev: null, today: '2026-11-15', lots: [LP], metrc: [fRow('F1-TD-09012026', 'S', 'F1', '2026-09-01', 90000, 'Tide')], links: pl, turn: LT,
      rows: [{ metrc_uid: 'A2', batch_code: 'F1-TD-9126-S', strain: 'Tide', item: 'FLOWER', harvest_date: '2026-09-01', status: 'WAITING FOR COA' }],
      labs: [lab('A1', { collected: '2026-09-15', completed: '2026-09-21', result: 'Pass' }), lab('A2', { collected: '2026-09-15' }), lab('A3', { sent_date: '2026-09-20' })] });
    const gP = MP.labs.groups.find(has('A1'));
    assert.deepEqual([gP.state, gP.nBack, gP.nStale, gP.stale, gP.partBack], ['back', 1, 1, true, true]);
    assert.deepEqual([BT2.labBubble('s', gP), BT2.labBubble('c', gP), BT2.labBubble('c', gP, true), BT2.labClass('s', gP), BT2.labClass('c', gP)],
      ['Test: RM1', 'COA: RM1 · not all', 'COA · not all', 'b2-ls', 'b2-lc warn']);
    assert.deepEqual([BT2.labClass('s', g9), BT2.labClass('c', g3), BT2.labClass('c', g1), BT2.labClass('s', g1)], ['b2-ls warn', 'b2-lc warn', 'b2-lc plan fut', 'b2-ls'], 'nothing back: amber on the Test');
    // a tag with no sheet row sent within the reader's 120 days isn't "finished long ago": no results after 30 days is
    // worth a look (amber); one sent before that stays plain (U12 above)
    const gN = MP.labs.groups.find(has('A3'));
    assert.deepEqual([gN.state, gN.items[0].gone, gN.stale, BT2.labBubble('s', gN)], ['quiet', false, true, 'Test: RM1 · no COA']);
    assert.equal(MQ.labs.groups[0].items[0].gone, true);
    assert.ok(/const FINISHED_DAYS = 120;/.test(html) && BT2.SHEET_DAYS === 120, "the 120 days are the sheet reader's");
    // the sentence: samples on time first, then those past the usual day, never counted twice
    const MO = BT2.build({ weeks: [], rows: [], ev: null, today: '2026-11-15', turn: LT,
      lots: [LA, flowLot('15TH|B|2026-10-20', 'Tide', '2026-10-30', 50, 50, { metrc_harvests: ['B-TD-10202026'] })],
      metrc: [fRow('F1-TB-10292026', 'F', 'F1', '2026-10-29', 90000, 'TideBanger'), fRow('B-TD-10202026', 'I', 'B', '2026-10-20', 90000, 'Tide')],
      links: new Map([...['O1', 'O2', 'O3'].map(u => [u, [ln('F1-TB-10292026', 'L-F')]]), ...['O4', 'O5'].map(u => [u, [ln('B-TD-10202026', 'L-I')]])]),
      labs: [...['O1', 'O2', 'O3'].map(u => lab(u, { sent_date: '2026-11-12' })), ...['O4', 'O5'].map(u => lab(u, { collected: '2026-11-02' }))] });
    assert.deepEqual(['n', 'due', 'late', 'from', 'to'].map(k => MO.labs.out[k]), [5, 3, 2, '2026-11-18', '2026-11-18']);
    const dW = d => 'Wed ' + d;
    assert.equal(BT2.atLabText(MO.labs.out, d => d, dW), '3 samples at the lab, results about Wed 2026-11-18. 2 more past the usual day.');
    assert.deepEqual([{ n: 2, due: 0, late: 2 }, { n: 1, due: 1, late: 0, from: 'a', to: 'a' }, { n: 3, due: 2, late: 0, from: 'a', to: 'b' }, { n: 0, due: 0, late: 0 }, { n: 2, due: 0, late: 0 }]
      .map(o => BT2.atLabText(o, d => d, dW)), ['2 samples at the lab, past the usual day.', '1 sample at the lab, results about Wed a.', '2 samples at the lab, results about a to b. 1 more at the lab.', '', '2 samples at the lab.']);
    // without the lineage (its read failed) the tags with no sheet row wait, and the sentence says how many
    const ML0 = BT2.build({ weeks: [], rows: rowsL, ev: null, today: '2026-11-15', lots: [LA, LBt, LC], metrc: mrowsL, labs: labsL, links: null, turn: LT });
    assert.deepEqual(ML0.labs.loose.filter(x => x.why === 'unplaced').map(x => x.item.uid).sort(), ['U1', 'U2', 'U3', 'U4']);
    assert.deepEqual([ML0.labs.out.n, ML0.labs.out.due], [2, 2], 'out samples not placed still count, by their own day');
    // the page: the lab results read on open, on the polls (every 10 minutes at most) and on Refresh; the lineage read with
    // the Metrc harvests (never the Batches page's S.hv); the build call; the card and its actions; amber and purple, no red
    const fnB = name => { const i = html.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return html.slice(i, html.indexOf('\n}\n', i)); };
    assert.ok(/fresh && \(S\.view === 'batches' \|\| S\.view === 'week' \|\| S\.view === 'batches2'\)\) render\(\)/.test(fnB('loadLabs')), 'a fresh lab read redraws Batch V2');
    assert.equal((html.match(/b2Labs\(true\); b2LoadMetrc\(true\); b2LoadFlow\(true\); \}/g) || []).length, 3, 'boot, the 5-minute poll and coming back read the lab results');
    assert.ok(/loadLabs\(false\); b2LoadMetrc\(false\); b2LoadFlow\(false\); \}/.test(html), 'Refresh reads them at once');
    assert.ok(/10 \* 60 \* 1000/.test(fnB('b2Labs')) && /loadLabs\(quiet\)/.test(fnB('b2Labs')), 'the polls read the lab results every 10 minutes at most');
    assert.ok(/if \(sb && !labsLoading && !S\.labsAt && !S\.labsErr\) loadLabs\(true\);/.test(fnB('renderBatches2')), 'the first read when Batch V2 opens');
    assert.ok(b2load.indexOf("from('pipeline_batch_harvests')") > b2load.indexOf('if (!H || forced'), 'the lineage is read only when the Metrc harvests are');
    // ...and again on a poll while its last read failed; the sentence says when it couldn't be read, and how many wait
    const b2lm = fnB('b2LoadMetrc'), lmAt = b2lm.indexOf('if (!H || forced');
    assert.ok(lmAt > 0 && (b2lm.match(/await b2ReadLinks\(\)/g) || []).length === 2 && b2lm.indexOf('await b2ReadLinks()') > lmAt && /\} else if \(!H\.links\) \{\s*\/\/[^\n]*\n\s*try \{ H\.links = await b2ReadLinks\(\);/.test(b2lm),
      'the lineage with the harvests, and again while its last read failed');
    assert.ok(/B2\.linksErr !== lerr/.test(b2lm) && /Couldn't read the Metrc \$\{B2\.hvErr \? 'harvests' : 'lineage'\}/.test(fnB('renderBatches2')), "a failed lineage read is said, never silent");
    assert.ok(/tested \$\{b2Day\(g\.sent \|\| g\.at\)\} @ \$\{siteName\(g\.site\)\}/.test(fnB('b2LabRowHTML')) && /why === 'baddate'/.test(fnB('b2LabRowHTML')),
      "a lot's Pre-rolls row names each send's site (a blend can go the same day from two lanes); its sheet days that don't fit are said");
    assert.ok(!/\$\{E\.over\} day/.test(b2src) && (fnB('b2LabHTML').match(/b2Days\(E\.over\)\} past the usual day/g) || []).length === 2, '"2 days past the usual day", never "2 day"');
    const lh = fnB('b2LabHTML');
    assert.ok(/it\.gone \? "Not on the Batch Label Sheet the app reads/.test(lh) && lh.includes('No row on the Batch Label Sheet has this METRC UID yet') && /it\.resend\) n\(/.test(lh) && /it\.coaAhead\) n\(/.test(lh) && /it\.bad \|\| \[\]/.test(lh),
      "the card's reasons: not on the sheet yet vs left out after 120 days, a retest, a COA RETURN DATE still to come, a sheet day that doesn't fit");
    assert.ok(/mailFor\(b2ItLab\(it\), it\.row\)/.test(lh) && /lab = b2ItLab\(it\)/.test(fnB('b2LabFacts')), "a retest's facts are its own sample's, not the earlier COA's");
    assert.ok(/labs: S\.labs \?/.test(b2src) && /links: B2\.hv \? B2\.hv\.links/.test(b2src) && /turn: S\.labTurn/.test(b2src), 'the build gets the lab results, the lineage and the turnaround');
    const bo = fnB('b2Open');
    assert.ok(/id\.startsWith\('l:'\)/.test(bo) && /b2LabHTML\(g, k \|\| 's'\)/.test(bo) && /B2\.open = \{ id, el, k \}/.test(bo), "a testing bubble opens its send's card");
    const lc = fnB('b2LabHTML');
    assert.ok(lc.includes('data-act="bt-mail"') && lc.includes('data-act="b2-sched"') && lc.includes('data-act="b2-only"') && /BSTEP\.card\('Test'/.test(lc) && /BSTEP\.card\('COA'/.test(lc),
      "the card: the order e-mail, the schedule, the Batches page, and each batch's Test and COA facts");
    assert.ok(/case 'b2-sched': b2Close\(\); btSched\(/.test(html) && /case 'b2-only': b2Close\(\); S\.view = 'batches'; btShowOnly\(/.test(html), 'the two actions, the view first');
    assert.ok(/!e\.target\.closest\('\.bt-mailback'\)\) b2Close\(\)/.test(fnB('b2Init')), 'the order e-mail opened from the card leaves it open');
    assert.ok(/function b2StepHTML\(/.test(b2src) && !/bpopHTML\(/.test(b2src), "Batch V2 draws BSTEP's cards itself (bpopHTML paints a fail red)");
    const b2css = html.slice(html.indexOf('/* Batch V2 (beta'), html.indexOf('/* Batch V2 end */'));
    assert.ok(!/#C00000|#E02424|#B42318|#F8C9C9|#DC2626|#EF4444|#B91C1C/i.test(b2css), "no red in Batch V2's styles (red on the app means red on the sheet)");
    console.log(`batch V2 testing: ${MLab.labs.groups.length} sends from ${labsL.length} lab rows (one Test and one COA each), flower on its lot's track by Metrc lineage, pre-rolls on their own, vapes off, quiet after 30 days, the give-way rule never overlaps`);
    console.log('batch V2 testing fixes: a retest is a send of its own at the lab, a COA RETURN DATE typed ahead is not back, a sheet day that cannot be the batch\'s gives way to the lab\'s, part back flags the COA, the sentence never counts a sample twice, a failed lineage read is said and tried again');
  }

  // Pack bubbles (Gianni, 2026-11-16: "we also need packaging bubbles to be added"): one per lot (jars) or site (pre-rolls)
  // and pack day, from the Batch Label Sheet's PCKG DATE and counted units, placed as Testing places a tag (made-up rows)
  {
    const T0 = '2026-11-16', LTp = { n: 30, sent: 6, sent90: 7, nColl: 30, coll: 5 };
    const ln = (n, l) => ({ name: n, license: l });
    const lab = (uid, o) => Object.assign({ metrc_uid: uid, sample_id: '', sent_date: null, collected: null, completed: null, result: null, product_type: 'Bulk Flower' }, o);
    let sr = 0;
    const row = (uid, item, strain, code, pk, o) => Object.assign({ sheet_row: ++sr, metrc_uid: uid, item, strain, batch_code: code, package_date: pk, status: 'DONE',
      total_units: null, budtender_units: null, harvest_date: null, finished: false }, o);
    // lots (trimmed = Metrc's first packaging day): A 23rd RM3 10/7 (10/18), B 25th RM1 10/29 (11/6), C Olympic RM3 8/1
    // (8/12), D 15th RMB 8/1 (8/12), E 23rd RM2 10/29 (11/8), F 25th RM2 10/30 (11/9)
    const lotsP = [flowLot('23RD|3|2026-10-07', 'TideBanger', '2026-10-18', 100, 20, { metrc_harvests: ['F3-TB-10072026'] }),
      flowLot('25TH|1|2026-10-29', 'Riptide', '2026-11-06', 100, 50, { metrc_harvests: ['F1-RT-10292026'] }),
      flowLot('OLYMPIC|3|2026-08-01', 'Black Light', '2026-08-12', 100, 10, { metrc_harvests: ['F3-BL-08012026'] }),
      flowLot('15TH|B|2026-08-01', 'Tide', '2026-08-12', 100, 10, { metrc_harvests: ['B-TD-08012026'] }),
      flowLot('23RD|2|2026-10-29', 'Antidote', '2026-11-08', 100, 90, { metrc_harvests: ['F2-AN-10292026'] }),
      flowLot('25TH|2|2026-10-30', 'Zangbanger', '2026-11-09', 100, 90, { metrc_harvests: ['F2-ZB-10302026'] })];
    const mrowsP = [fRow('F3-TB-10072026', 'S', 'F3', '2026-10-07', 300000, 'TideBanger'), fRow('F1-RT-10292026', 'F', 'F1', '2026-10-29', 300000, 'Riptide'),
      fRow('F3-BL-08012026', 'O', 'F3', '2026-08-01', 300000, 'Black Light'), fRow('B-TD-08012026', 'I', 'B', '2026-08-01', 300000, 'Tide'),
      fRow('F2-AN-10292026', 'S', 'F2', '2026-10-29', 300000, 'Antidote'), fRow('F2-ZB-10302026', 'F', 'F2', '2026-10-30', 300000, 'Zangbanger'),
      // no lot: 23rd RM2 4/1 (for the code rules), and room 2 harvested at two sites on 3/1 and 3/2
      fRow('F2-RT-04012026', 'S', 'F2', '2026-04-01', 100000, 'Riptide'), fRow('F2-XA-03012026', 'S', 'F2', '2026-03-01', 100000, 'Riptide'),
      fRow('F2-XB-03022026', 'F', 'F2', '2026-03-02', 100000, 'Riptide')];
    const linksP = new Map([...['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'X1', 'X2', 'R1', 'R2'].map(u => [u, [ln('F3-TB-10072026', 'L-S')]]),
      ...['Q1', 'Q2'].map(u => [u, [ln('F1-RT-10292026', 'L-F')]]), ['T1', [ln('F3-BL-08012026', 'L-O')]], ...['W1', 'W5'].map(u => [u, [ln('B-TD-08012026', 'L-I')]]),
      ...['U1', 'U3', 'U5', 'U6', 'U7'].map(u => [u, [ln('F2-AN-10292026', 'L-S')]]), ...['U2', 'U4'].map(u => [u, [ln('F2-ZB-10302026', 'L-F')]])]);
    const pr = [
      // jars of lot A, 1,000 jars and 100 pouches on 11/2 and 11/3, the first row's code saying 25th RM1; a third on 11/6
      row('P1', 'FLOWER', 'TideBanger', 'F1-TB-10726-F', '2026-11-02', { total_units: 600, budtender_units: 60 }),
      row('P2', 'FLOWER', 'TideBanger', 'F3-TB-10726-S', '2026-11-03', { total_units: 400, budtender_units: 40 }),
      row('P3', 'FLOWER', 'TideBanger', 'F3-TB-10726-S', '2026-11-06', { total_units: 1000, budtender_units: 100 }),
      row('P4', 'FLOWER', 'TideBanger', 'F3-TB-10726-S', '2026-11-04', { total_units: 500, status: 'FAILED TESTING' }),
      // failed before it was packed (no PCKG DATE): counted by its HRVST DATE, once though typed twice; one from 2025 is not
      row('P5', 'FLOWER', 'TideBanger', 'F3-TB-10726-S', null, { status: 'FAILED TESTING', harvest_date: '2026-10-07' }),
      row('P5', 'FLOWER', 'TideBanger', 'F3-TB-10726-S', null, { status: 'FAILED TESTING', harvest_date: '2026-10-07' }),
      row('P6', 'FLOWER', 'TideBanger', 'F3-TB-12125-S', null, { status: 'FAILED TESTING', harvest_date: '2025-12-01' }),
      // lot B: not counted yet (PACKAGING), and a PCKG DATE ahead
      row('Q1', 'FLOWER', 'Riptide', 'F1-RT-102926-F', '2026-11-12', { total_units: 500, status: 'PACKAGING' }),
      row('Q2', 'FLOWER', 'Riptide', 'F1-RT-102926-F', '2026-11-20', { status: 'WAITING FOR LABELS' }),
      // pre-rolls of lot A rolled 11/10 (R1 goes to the lab 5 days later)
      row('R1', '5PK', 'TideBanger', 'TB-10726-S-5PK', '2026-11-10', { total_units: 600 }),
      row('R2', '1G Preroll', 'TideBanger', 'TB-10726-S-1', '2026-11-10', { total_units: 600 }),
      // no lineage (older than the copy): the code (23rd RM2, 4/2), the code's room and day, room 2 at two sites, strain + day
      row('S1', 'FLOWER', 'Riptide', 'F2-RT-4226-S', '2026-04-20', { total_units: 300, harvest_date: '2026-04-02' }),
      row('S2', 'FLOWER', 'Riptide', 'F2-RT-4126-1', '2026-04-22', { total_units: 300, harvest_date: '2026-04-01' }),
      row('S3', 'FLOWER', 'Riptide', 'F2-RT-3126-1', '2026-03-20', { total_units: 300, harvest_date: '2026-03-01' }),
      row('S4', '1G', 'Riptide', 'RT-4226-1', '2026-04-25', { total_units: 400, harvest_date: '2026-04-02' }),
      // lot C 30 days after its trim with nothing between; lot D 10 days after a riding COA
      row('T1', 'FLOWER', 'Black Light', 'F3-BL-8126-O', '2026-09-11', { total_units: 1000, budtender_units: 100 }),
      row('W1', 'FLOWER', 'Tide', 'B-TD-8126-I', '2026-09-15', { total_units: 300 }),
      // a PCKG DATE before the harvest, and one 61 days ahead
      row('X1', 'FLOWER', 'TideBanger', 'F3-TB-10726-S', '2026-03-20', { total_units: 100 }),
      row('X2', 'FLOWER', 'TideBanger', 'F3-TB-10726-S', '2027-01-16', { total_units: 100 }),
      // one tag typed on two rows
      row('W5', 'FLOWER', 'Tide', 'B-TD-8126-I', '2026-10-20', { total_units: 200 }),
      row('W5', 'FLOWER', 'Tide', 'B-TD-8126-I', '2026-10-20', { total_units: 200 }),
      // unfinished rows (no PCKG DATE) for rule 1; U7 is dated in the run's window
      row('U1', 'FLOWER', 'Antidote', 'F2-AN-102926-S', null, { status: 'WAITING FOR TESTING' }),
      row('U2', 'FLOWER', 'Zangbanger', 'F2-ZB-103026-F', null, { status: 'WAITING FOR TESTING' }),
      row('U3', 'FLOWER', 'Voodoo', 'F2-VD-102926-S', null, { status: 'WAITING FOR TESTING' }),
      row('U4', 'FLOWER', 'Voodoo', 'F2-VD-103026-F', null, { status: 'WAITING FOR TESTING' }),
      row('U5', 'FLOWER', 'Black Light', 'F2-BL-102926-S', null, { status: 'WAITING FOR TESTING' }),
      row('U6', 'FLOWER', 'Tide', 'F2-TD-102926-S', null, { status: 'WAITING FOR TESTING' }),
      row('U7', 'FLOWER', 'Tide', 'F2-TD-102926-S', '2026-11-21', { status: 'WAITING FOR TESTING' }),
    ];
    // the pipeline sheet's jar runs: Black Light 11/10-12 (ended 4 days ago), and 11/23 to 12/7
    const jl = (strain, lbs) => ({ strain, size: '3.5g', n: null, lbs: lbs ?? null, cases: null });
    const jarsOn = (date, lines) => ({ date, items: [{ type: 'jars', title: 'JARS', lines }] });
    const run1 = [jl('ANTIDOTE'), jl('ZANGBANGER', 12), jl('VOODOO'), jl('TIDE')];
    const wkP = [{ days: [jarsOn('2026-11-10', [jl('BLACK LIGHT')]), jarsOn('2026-11-12', [jl('BLACK LIGHT')]),
      ...['2026-11-23', '2026-11-26', '2026-11-30', '2026-12-03', '2026-12-07'].map(d => jarsOn(d, run1))] }];
    const labsP = [lab('R1', { product_type: 'Preroll', sent_date: '2026-11-15' }), lab('W1', { collected: '2026-08-30', completed: '2026-09-05', result: 'Pass' })];
    const baseP = { weeks: wkP, rows: [], ev: null, today: T0, lots: lotsP, metrc: mrowsP, labs: labsP, links: linksP, turn: LTp };
    const MK = BT2.build(Object.assign({ packRows: pr }, baseP)), PK = MK.packs;
    const G = id => PK.groups.find(g => g.id === id), unit = id => MK.sites.flatMap(L => L.units).find(u => u.id === id);
    const hA = 'h:23RD|3|2026-10-07', hB = 'h:25TH|1|2026-10-29', hD = 'h:15TH|B|2026-08-01', hE = 'h:23RD|2|2026-10-29', hF = 'h:25TH|2|2026-10-30', h4 = 'h:23RD|2|2026-04-01';
    // B1: two jar rows of one lot 1 day apart are one group; 4 days on is another
    const gA = G(`p:${hA}|2026-11-02`), gA2 = G(`p:${hA}|2026-11-06`);
    assert.deepEqual([gA.rows.map(i => i.uid), gA.day, gA.dayTo, gA.units.jar, gA.units.pouch, gA.state, gA.own], [['P1', 'P2'], '2026-11-02', '2026-11-03', 1000, 100, 'done', false]);
    assert.ok(Math.abs(gA.lb - (1000 * 3.5 + 100 * 1.5) / 453.59237) < 1e-9, 'pounds = units x grams (jars 3.5 g, pouches 1.5 g)');
    assert.deepEqual([BT2.packBubble(gA), BT2.packBubble(gA, true), BT2.packClass(gA)], ['Jars: 8 lbs', 'Jars', 'b2-pk']);
    assert.deepEqual([gA2.rows.map(i => i.uid), gA2.own], [['P3'], false], "a row 4 days on is a second group, still on the lot's track");
    // B2: failed testing is never drawn, and is counted for the lot's card
    assert.ok(!PK.groups.some(g => g.rows.some(i => ['P4', 'P5', 'P6'].includes(i.uid))) && !PK.loose.some(i => ['P5', 'P6'].includes(i.uid)), 'a FAILED TESTING row is in no group');
    assert.equal(PK.failed.get(hA), 2, 'failed rows of the lot: P4 (packed 11/4) and P5 (no PCKG DATE, by its HRVST DATE, typed twice, counted once); P6 (2025) not');
    // B3, B4: not counted yet, and a PCKG DATE ahead
    const gQ1 = G(`p:${hB}|2026-11-12`), gQ2 = G(`p:${hB}|2026-11-20`);
    assert.deepEqual([gQ1.state, gQ1.nCounted, gQ1.lb, BT2.packBubble(gQ1), BT2.packClass(gQ1)], ['pending', 0, 0, 'Jars', 'b2-pk plan'], 'PACKAGING with 500 units is not counted yet');
    assert.deepEqual([gQ2.state, BT2.packBubble(gQ2), BT2.packClass(gQ2)], ['plan', 'Jars', 'b2-pk plan fut'], 'a PCKG DATE after today: dashed, the purple glow');
    // B5: pre-rolls, one site and day
    const gR = G('p:pr:23RD|2026-11-10');
    assert.deepEqual([gR.kind, gR.site, gR.units['5pk'], gR.units['1g'], BT2.packBubble(gR), BT2.packBubble(gR, true)], ['preroll', '23RD', 600, 600, 'Pre-rolls: 6 lbs', 'PR']);
    // B6: Metrc lineage beats the batch code
    assert.deepEqual([gA.site, gA.how, gA.rows[0].codeSite], ['23RD', ['lineage'], '25TH'], 'lineage wins over the code (F1-TB-10726-F reads 25th)');
    // B7: the code, the code's room and day (one site only), strain + day for a pre-roll that names no site
    const itP = u => PK.groups.flatMap(g => g.rows).find(i => i.uid === u) || PK.loose.find(i => i.uid === u);
    assert.deepEqual(['S1', 'S2', 'S3', 'S4'].map(u => [itP(u).hid, itP(u).site, itP(u).how, itP(u).why]),
      [[h4, '23RD', 'code', ''], [h4, '23RD', 'room+day', ''], ['', '', '', 'unplaced'], [h4, '23RD', 'strain+day', '']]);
    assert.deepEqual(G(`p:${h4}|2026-04-20`).how, ['code', 'room+day'], 'the card can name each rule');
    // B8: 30 days after the trim with nothing between: a unit of its own that keeps its room; 10 days after a riding COA: rides
    const gT = G('p:h:OLYMPIC|3|2026-08-01|2026-09-11'), gW = G(`p:${hD}|2026-09-15`), gLD = MK.labs.groups.find(g => g.hid === hD);
    assert.deepEqual([gT.own, BT2.packBubble(gT), BT2.packBubble(gT, true), unit(gT.id).ev], [true, 'Jars: RM3: 8 lbs', 'Jars: RM3', [gT]]);
    assert.deepEqual([gW.own, gLD.own, unit(hD).ev.map(g => g.id)], [false, false, [gLD.id, gW.id]], "on the lot's track after its COA: H, T, Test, COA, Jars");
    // B9: pre-rolls ride the pre-roll send that tests one of their tags 5 days later; with none, a unit of their own
    const gL = MK.labs.groups.find(g => g.kind === 'preroll' && g.items.some(i => i.uid === 'R1')), gS4 = G('p:pr:23RD|2026-04-25');
    assert.deepEqual([gR.ride, gR.own, unit(gL.id).ev.map(g => g.id), unit(gL.id).start], [gL.id, false, [gR.id, gL.id], '2026-11-10']);
    assert.deepEqual([gS4.own, gS4.ride, unit(gS4.id).ev], [true, '', [gS4]]);
    // B10: a PCKG DATE before the harvest, or more than 60 days ahead: not drawn
    assert.deepEqual(PK.loose.filter(i => i.why === 'baddate').map(i => [i.uid, i.bad.why, i.hid]), [['X1', 'before', hA], ['X2', 'ahead', hA]]);
    // B11: a (tag, product) typed on two rows counts once
    const gW5 = G(`p:${hD}|2026-10-20`);
    assert.deepEqual([gW5.rows.length, gW5.dups, gW5.units.jar, gW5.nCounted, gW5.own], [1, 1, 200, 1, true]);
    // B12: rule 1, jars the pipeline sheet plans on the one lot that holds the strain unfinished
    const run = 'jars-2026-11-23', gU = G(`p:${hE}|plan|${run}`), gZ = G(`p:${hF}|plan|${run}`);
    assert.deepEqual([gU.day, gU.dayTo, gU.state, gU.rows.map(i => i.uid), gU.plan.lines.map(l => l.strain), BT2.packBubble(gU), BT2.packClass(gU)],
      ['2026-11-23', '2026-12-07', 'plan', ['U1'], ['ANTIDOTE'], 'Jars', 'b2-pk plan fut'], 'one unfinished Antidote lot: a planned Jars bubble on the run');
    assert.deepEqual([gZ.rows.map(i => i.uid), BT2.packBubble(gZ), BT2.packBubble(gZ, true)], [['U2'], 'Jars: ≈12 lbs', 'Jars'], "a plan line's pounds");
    assert.deepEqual(PK.ties.map(t => [t.strain, t.first, t.last, t.hids.slice().sort()]), [['VOODOO', '2026-11-23', '2026-12-07', [hE, hF].sort()]], 'two lots hold it: a tie, no bubble');
    assert.ok(!PK.groups.some(g => g.plan && g.rows.some(i => ['U3', 'U4', 'U5', 'U6'].includes(i.uid))) && PK.groups.filter(g => g.plan).length === 2,
      'nothing for the tie, for the run that ended 4 days ago, or for a line a dated row in the window covers');
    // B13: the words never say "packaged" (on Batch V2 that is the trim), and every number is pounds
    const words = PK.groups.flatMap(g => [BT2.packBubble(g), BT2.packBubble(g, true)])
      .concat([BT2.packBubble({ kind: 'flower', own: false, nCounted: 1, lb: 0.3, plan: null }), BT2.packBubble({ kind: 'preroll', nCounted: 0, lb: 0, plan: null })]);
    assert.ok(words.includes('Jars: <1 lbs') && words.includes('Pre-rolls'));
    assert.ok(words.every(w => !/packag/i.test(w)), 'never "packaged"');
    assert.ok(words.every(w => !/\d/.test(w.replace(/RM[0-9A-Z?]+/g, '').replace(/[≈<]?[\d,]+ lbs/g, ''))), 'every number is followed by " lbs"');
    // B14: the wide rows never move what is drawn today (harvests, trims, Testing)
    const M0p = BT2.build(baseP), lj = X => X.labs.groups.map(g => [g.id, g.hid, g.own]);
    const evL = X => X.sites.flatMap(L => L.units.filter(u => u.h).map(u => [u.id, u.ev.filter(g => g.type === 'lab').map(g => g.id)]));
    assert.deepEqual([M0p.harvests, M0p.trims, lj(M0p), evL(M0p)], [MK.harvests, MK.trims, lj(MK), evL(MK)], 'packRows never moves what is drawn today');
    assert.deepEqual([M0p.packs.groups.length, M0p.packs.loose.length, M0p.packs.ties.length, M0p.packs.failed.size], [0, 0, 0, 0]);
    // B15: Jars packed while a riding send of the lot is at the lab (after its Test, before its COA) stay on the lot's
    // track but are drawn after that COA (BT2.evOrder), so Test, the at-lab line and the COA keep their days; Jars after
    // the COA ride as before
    {
      const linksV = new Map([...linksP, ...['V1', 'V2', 'V3'].map(u => [u, [ln('F1-RT-10292026', 'L-F')]])]);
      const rowsV = [row('V2', 'FLOWER', 'Riptide', 'F1-RT-102926-F', '2026-11-17', { status: 'WAITING FOR LABELS' }),
        row('V3', 'FLOWER', 'Riptide', 'F1-RT-102926-F', '2026-11-25', { status: 'WAITING FOR LABELS' })];
      const MV = BT2.build(Object.assign({}, baseP, { weeks: [], labs: [lab('V1', { sent_date: '2026-11-12' })], links: linksV, packRows: rowsV }));
      const LV = MV.labs.groups.find(g => g.hid === hB), uV = id => MV.sites.flatMap(L => L.units).find(u => u.id === id);
      const gV2 = MV.packs.groups.find(g => g.id === `p:${hB}|2026-11-17`), gV3 = MV.packs.groups.find(g => g.id === `p:${hB}|2026-11-25`);
      assert.ok(LV && !LV.own && LV.sent === '2026-11-12' && LV.at > '2026-11-17' && LV.at < '2026-11-25', `the send is at the lab over the first pack day (COA ${LV && LV.at})`);
      assert.deepEqual([gV2.own, gV2.after, BT2.packBubble(gV2), gV3.own, gV3.after, uV(hB).ev.map(g => g.id)], [false, LV.id, 'Jars', false, '', [LV.id, gV2.id, gV3.id]],
        "Jars between the send's Test and its COA: on the lot's track, marked to go after that COA; Jars after the COA: as before");
      // drawn: Test, COA, then those Jars (BT2.row then moves them on past the COA); without the mark, by day
      const bx = (k, g, x) => ({ k, g, x });
      const order = BT2.evOrder([bx('s', LV, 100), bx('p', gV2, 150), bx('c', LV, 160), bx('p', gV3, 400)]).map(b => b.k + (b.g === gV3 ? '3' : ''));
      assert.deepEqual(order, ['s', 'c', 'p', 'p3'], 'the at-lab line (Test next to its COA) and the COA on its day are kept');
      assert.deepEqual(BT2.evOrder([bx('s', LV, 100), bx('p', Object.assign({}, gV2, { after: '' }), 150), bx('c', LV, 160)]).map(b => b.k), ['s', 'p', 'c']);
      assert.deepEqual(BT2.evOrder([bx('c', LV, 160), bx('p', { kind: 'flower', after: '' }, 160), bx('p', { kind: 'preroll' }, 160), bx('s', LV, 160)]).map(b => b.k + (b.k === 'p' ? b.g.kind : '')),
        ['ppreroll', 's', 'c', 'pflower'], 'on one day: Pre-rolls, Test, COA, Jars');
    }
    // the page: the wide rows go to the build, a card's link opens the Pack card (before the trim fallback), the lot's cards
    // list its Jars and Pre-rolls
    const fnP = name => { const i = html.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return html.slice(i, html.indexOf('\n}\n', i)); };
    assert.ok(/BATR\.fromCSV\(S\.batLiveText, PIPE\.addDays\('2026-01-01', BT2\.SHEET_DAYS\)\)/.test(fnP('b2PackRows')), 'Pack re-reads the tab back to 1/1/26');
    const rb = fnP('renderBatches2');
    // Pack rows from the live tab only while the rows shown elsewhere are its (S.bat.live); after a failed live read with
    // a newer hourly copy shown, the copy's rows, never the older live text (and the card says older packaging isn't read)
    const prOf = St => new Function('S', 'B2', 'BATR', 'PIPE', 'BT2', `${fnP('b2PackRows')}\n}\nreturn b2PackRows;`)(St, {}, { fromCSV: () => ({ rows: ['wide'] }) }, PIPE, BT2)();
    assert.deepEqual([prOf({ batLiveText: 'csv', bat: { rows: ['copy'], live: { at: 1 } } }), prOf({ batLiveText: 'csv', bat: { rows: ['copy'], live: null } }), prOf({ batLiveText: '', bat: { rows: ['copy'], live: null } }), prOf({ batLiveText: 'csv', bat: null })],
      [['wide'], ['copy'], ['copy'], []], 'Pack re-reads the live tab only while it is what the page shows');
    assert.ok(fnP('b2PackHTML').includes("if (!S.batLiveText || !(S.bat && S.bat.live)) note(\"Older packaging"), "the card's note follows the same test");
    assert.ok(fnP('b2PackHTML').includes(' as RM${lt.room}'), "the Lot row names the trim's room when the trim sheet names it differently");
    assert.ok(/drawn after that COA/.test(fnP('b2PackHTML')), 'the Jars card says why it is drawn after the COA');
    const bo = fnP('b2Open');
    assert.ok(/id\.startsWith\('p:'\)/.test(bo) && bo.indexOf("startsWith('p:')") < bo.indexOf('M.trims.find') && /b2PackHTML\(pk\)/.test(bo), "the p: branch, before the trim fallback");
    assert.ok(/b2PackRowHTML\(h\)/.test(fnP('b2HarvestHTML')) && /b2PackRowHTML\(h\)/.test(fnP('b2TrimHTML')), "a lot's harvest and trim cards list its Jars and Pre-rolls");
    const n = s => PK.groups.filter(g => g.state === s).length;
    console.log(`batch V2 pack: ${PK.groups.length} Jars and Pre-rolls bubbles from ${pr.length} sheet rows (${n('done')} done, ${n('pending')} not counted, ${n('plan')} planned, ${PK.ties.length} tie), placed by lineage, sheet, code, room + day and strain + day; failed and impossible dates not drawn; Testing unchanged`);
  }

  // the Sales band (Gianni, 2026-11-16: "it doesn't look like anything for sales has been added yet"): one row per channel
  // (Nabis, Distru, Bulk) or one folded row, one bubble a week, from the flow job's block in pipeline_flow_meta.summary.sales
  // (made-up weeks; today a Wednesday, so the week of 11/16 is the current one and Metrc's copy has lines through 11/12)
  {
    const T1 = '2026-11-18';
    const SA = { v: 1, sig: 'abc123def456', at: { app: '2026-11-18T15:01:58Z', metrc: '2026-11-13T17:00:50Z', bulk_to: '2026-11-12', n_from: '2026-01-19', d_from: '2026-01-13', err: '' },
      weeks: [
        { w: '2026-11-23', ns: { lb: 3.2, u: { jar: 400 }, s: 0 } },
        { w: '2026-10-05', t: { lb: 26.4, u: 3000 } },
        { w: '2026-10-12', n: { lb: 5, u: { jar: 300 }, s: 2 }, d: { lb: 10, u: { jar: 600 }, s: 4, m: 0, mu: 0 }, b: { lb: 100, trim: 0, site: [['23RD', 100]], buyer: [['Buyer A', 100]] } },
        { w: '2026-10-19', n: { lb: 6 }, d: { lb: 11 }, b: { lb: 50, trim: 0.3, site: [['25TH', 50]], buyer: [] } },
        { w: '2026-10-26', n: { lb: 7 }, d: { lb: 12 }, b: { lb: 0, trim: 84, site: [], buyer: [] }, t: { lb: 26, u: 3400 } },
        { w: '2026-11-02', n: { lb: 8 }, d: { lb: 13 }, b: { lb: 146.2, trim: 91.2, site: [['25TH', 146.2]], buyer: [['Price Co', 146.2]] } },
        { w: '2026-11-09', n: { lb: 11, u: { jar: 512, '5pk': 220, '1g': 340, pouch: 12 }, s: 22 }, d: { lb: 17.6, s: 140, m: 0, mu: 0 },
          b: { lb: 42.3, trim: 0, site: [['23RD', 42.3]], buyer: [['Buyer B', 42.3]] }, t: { lb: 24.6, u: 2900 } },
        // after Metrc's copy: its bulk and pickups are not read yet, whatever the block says
        { w: '2026-11-16', n: { lb: 10 }, ns: { lb: 5, u: { jar: 600 }, s: 3 }, d: { lb: 3 }, b: { lb: 9, trim: 2, site: [], buyer: [] }, t: { lb: 4, u: 500 } },
      ] };
    const SW = BT2.salesWeeks(SA, T1), K = w => SW.find(k => k.w === w), words = (ch, k) => [0, 1, 2].map(s => BT2.salesBubble(ch, k, s));
    assert.deepEqual(SW.map(k => k.w), ['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'], 'weeks in order');
    // C1: the current week holds scheduled Nabis lines: dashed, the purple glow (its other rows are not)
    const kc = K('2026-11-16'), kf = K('2026-11-23');
    assert.deepEqual([kc.cur, kc.fut, kc.end, kc.nabis.sched, kf.fut, kf.cur], [true, false, '2026-11-22', 5, true, false]);
    assert.deepEqual([BT2.salesClass('nabis', kc), BT2.salesClass('all', kc), BT2.salesClass('distru', kc), BT2.salesClass('nabis', K('2026-11-09'))],
      ['b2-wk plan fut', 'b2-wk all plan fut', 'b2-wk', 'b2-wk']);
    // C2: the words, exactly
    assert.deepEqual(words('nabis', K('2026-11-09')), ['Nabis: 25 in · 11 sold', 'N: 11 sold', 'N']);
    assert.deepEqual(words('nabis', K('2026-10-05')), ['Nabis: 26 in', 'N: 26 in', 'N'], 'a week with only pickups');
    const kIn = BT2.salesWeeks({ v: 1, at: { bulk_to: '2026-11-17' }, weeks: [{ w: '2026-11-16', n: { lb: 10 }, ns: { lb: 5 }, t: { lb: 26 } }] }, T1)[0];
    assert.equal(BT2.salesBubble('nabis', kIn), 'Nabis: 26 in · ≈15 sold', 'sold and scheduled, about');
    assert.deepEqual(words('nabis', kf), ['Nabis: ≈3 sold', 'N: ≈3 sold', 'N'], 'a week still to come');
    assert.deepEqual(words('distru', K('2026-11-09')), ['Distru: 18 sold', 'D: 18 sold', 'D']);
    assert.deepEqual(words('bulk', K('2026-11-02')), ['Bulk: 146 sold · 91 trim', 'B: 146 sold', 'B']);
    assert.equal(BT2.salesBubble('bulk', K('2026-10-26')), 'Bulk: 84 trim', 'trim only');
    assert.equal(BT2.salesBubble('bulk', K('2026-10-19')), 'Bulk: 50 sold', 'trim under half a pound is not said');
    assert.deepEqual(words('all', K('2026-11-09')).slice(0, 2), ['N 11 · D 18 · B 42 lbs', '71 lbs']);
    assert.deepEqual(words('all', kc), ['N ≈15 · D 3 lbs', '≈18 lbs', ''], 'folded, scheduled');
    assert.equal(BT2.salesBubble('all', K('2026-11-02')), 'N 8 · D 13 · B 146 · Trim 91 lbs');
    const kLt = BT2.salesWeeks({ v: 1, at: {}, weeks: [{ w: '2026-11-09', n: { lb: 0.3 } }] }, T1)[0];
    assert.equal(BT2.salesBubble('nabis', kLt), 'Nabis: <1 sold', 'under half a pound');
    const kTiny = BT2.salesWeeks({ v: 1, at: {}, weeks: [{ w: '2026-11-23', ns: { lb: 0.2 } }] }, T1)[0];
    assert.deepEqual([BT2.salesBubble('nabis', kTiny), BT2.salesBubble('all', kTiny), BT2.salesBubble('all', kTiny, 1), BT2.salesClass('nabis', kTiny)],
      ['Nabis: <1 sold', 'N <1 lbs', '<1 lbs', 'b2-wk plan fut'], 'scheduled, under half a pound: "<1" (never "≈<1"), still dashed purple');
    assert.deepEqual(['nabis', 'distru', 'bulk', 'all'].map(ch => BT2.salesBubble(ch, BT2.salesWeeks({ v: 1, at: {}, weeks: [{ w: '2026-11-09', n: { lb: 0.04 } }] }, T1)[0])), ['', '', '', ''], 'under 0.05 lb: no bubble');
    // C3: every number on a band bubble is followed by a word
    const all = SW.concat([kIn, kLt]).flatMap(k => ['nabis', 'distru', 'bulk', 'all'].flatMap(ch => words(ch, k))).filter(Boolean);
    assert.ok(all.length > 30 && all.every(w => !/\d/.test(w.replace(/[≈<]?[\d,]+ (in|sold|trim|lbs|·)/g, ''))), 'every number is followed by in, sold, trim, lbs or ·');
    assert.ok(all.every(w => !/price|dollar|revenue|\$|usd|amount|cost/i.test(w)), 'pounds and units only');
    // C4: bulk ends at the last day Metrc's copy read; a week after it has no bulk words and no pickups
    assert.deepEqual([K('2026-11-09').bulk.to, K('2026-11-09').inTo, K('2026-11-02').bulk.to, kc.bulk.to < kc.w, kc.nabis.in, kc.nabis.inU, BT2.salesBubble('bulk', kc), BT2.salesBubble('nabis', kc)],
      ['2026-11-12', '2026-11-12', '2026-11-08', true, null, null, '', 'Nabis: ≈15 sold']);
    assert.deepEqual([K('2026-11-09').bulk.site, K('2026-11-02').bulk.buyer, K('2026-11-09').nabis.u.jar, K('2026-11-09').nabis.s, K('2026-11-09').distru.s], [[['23RD', 42.3]], [['Price Co', 146.2]], 512, 22, 140]);
    // C5: three rows while the site tracks keep 26px, else one folded row; a phone always three
    assert.deepEqual([BT2.bandRows(450, 13), BT2.bandRows(450, 14), BT2.bandRows(360, 13), BT2.bandRows(300, 13, true), BT2.bandRows(550, 13)], [3, 1, 1, 3, 3]);
    // C6: the panel sums exactly the 4 full weeks before the current one (10/19 to 11/15 here)
    const B4 = BT2.band4w(SW, T1);
    assert.deepEqual([B4.from, B4.to, B4.nabis, +B4.distru.toFixed(1), +B4.bulk.toFixed(1), +B4.all.toFixed(1)], ['2026-10-19', '2026-11-15', 32, 53.6, 238.5, 324.1]);
    // C7: a week over by the page's today has nothing scheduled left (the job's today can lag: a run before midnight, a
    // Mac asleep): its scheduled lines count as sold, no ≈ and no purple glow
    const kPast = BT2.salesWeeks({ v: 1, at: {}, weeks: [{ w: '2026-11-09', n: { lb: 2.3, u: { jar: 300 } }, ns: { lb: 15.4, u: { jar: 2000 }, s: 2 } }] }, T1)[0];
    assert.deepEqual([BT2.salesClass('nabis', kPast), BT2.salesClass('all', kPast), BT2.salesBubble('nabis', kPast), BT2.salesBubble('all', kPast, 1), kPast.nabis.sched, kPast.nabis.u.jar, kPast.nabis.s, Object.keys(kPast.nabis.su).length],
      ['b2-wk', 'b2-wk all', 'Nabis: 18 sold', '18 lbs', 0, 2300, 2, 0], 'a past week never glows');
    // C8: a week bubble the sticky panel covers part of: its words start right of the panel and are the longest that fit
    // what is still in view (never the tail of its words)
    const wd = t => t.length * 7, T3 = ['Nabis: 26 in · 10 sold', 'N: 10 sold', 'N'];
    assert.deepEqual([90, 300, 140, 160, 285, 296].map(e => BT2.bandEdge(100, 200, e, T3, wd)),
      [null, null, { hidden: 40, text: 'Nabis: 26 in · 10 sold' }, { hidden: 60, text: 'N: 10 sold' }, { hidden: 185, text: 'N' }, { hidden: 196, text: '' }]);
    // the page's shape check: version 1, a sig, Mondays only; anything else is no block
    const fnS = name => { const i = html.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return html.slice(i, html.indexOf('\n}\n', i) + 2); };
    const b2SalesOk = new Function('BT2', `${fnS('b2SalesOk')}; return b2SalesOk;`)(BT2);
    assert.ok(b2SalesOk(SA) && b2SalesOk(SA).weeks.length === 8);
    assert.deepEqual([b2SalesOk(null), b2SalesOk({ ...SA, v: 2 }), b2SalesOk({ ...SA, sig: undefined }), b2SalesOk({ ...SA, weeks: [{ w: '2026-11-17' }] }), b2SalesOk({ ...SA, weeks: {} })], [null, null, null, null, null]);
    // D1: the sig rides b2LoadFlow's meta read (the polls and Refresh are unchanged); the body is read only when it moves
    const b2fl = fnS('b2LoadFlow');
    assert.ok(b2fl.includes('sales_sig:summary->sales->>sig') && b2fl.includes('sales_app:summary->sales->at->>app') && b2fl.includes('sales_err:summary->sales->at->>err'), 'the meta read carries the sales sig');
    assert.ok(b2fl.indexOf("select('sales:summary->sales')") > b2fl.indexOf('B2.sales.sig !== ss') && b2fl.indexOf('B2.sales.sig !== ss') > 0 && /b2SalesOk\(r\.data && r\.data\.sales\)/.test(b2fl), 'the body only when the sig moves');
    assert.equal((html.match(/select\('sales:summary->sales'\)/g) || []).length, 1, 'one place reads the sales body');
    // D1b: the body is read once per sig, a block the page refuses included: not again on each poll until the sig moves
    // (Refresh reads it again)
    const stub = { reads: 0, renders: 0, block: null, sig: '' };
    stub.sb = { from: t => { let sel = ''; const api = { select(x) { sel = x; return api; }, order() { return api; }, range: () => Promise.resolve({ data: [], error: null }),
      maybeSingle: () => t !== 'pipeline_flow_meta' ? Promise.resolve({ data: null, error: null })
        : sel === 'sales:summary->sales' ? (stub.reads++, Promise.resolve({ data: { sales: stub.block }, error: null }))
        : Promise.resolve({ data: { changed_at: 'c1', sales_sig: stub.sig, sales_app: '', sales_err: '' }, error: null }) }; return api; } };
    const LF = new Function('BT2', 'stub', `let sb = stub.sb, b2FlowLoading = false; const S = { view: 'batches2' }, B2 = {}, HV_FORCE_MS = 30000, B2_FLOW_COLS = 'lot_id';
      const render = () => { stub.renders++; };
      ${fnS('b2SalesOk')}
      async ${fnS('b2LoadFlow')}
      return { B2, run: q => b2LoadFlow(q) };`)(BT2, stub);
    stub.block = { ...SA, v: 2 }; stub.sig = 'aaa111bbb222';
    for (let i = 0; i < 4; i++) await LF.run(true);
    assert.deepEqual([stub.reads, LF.B2.sales, LF.B2.salesBad], [1, null, 'aaa111bbb222'], 'a refused block is read once, not on every poll');
    stub.block = { ...SA, sig: 'ccc333ddd444' }; stub.sig = 'ccc333ddd444';
    for (let i = 0; i < 3; i++) await LF.run(true);
    assert.deepEqual([stub.reads, LF.B2.sales && LF.B2.sales.sig, LF.B2.salesBad], [2, 'ccc333ddd444', ''], 'a new sig: read once, then not again');
    LF.B2.salesAt = 0; await LF.run(false);
    assert.equal(stub.reads, 3, 'Refresh reads it again');
    // D2: a week bubble and a panel figure open their cards, before the trim fallback
    const bo = fnS('b2Open');
    assert.ok(bo.indexOf("startsWith('w:')") > 0 && bo.indexOf("startsWith('k:')") > 0 && bo.indexOf("startsWith('w:')") < bo.indexOf('M.trims.find') && bo.indexOf("startsWith('k:')") < bo.indexOf('M.trims.find') &&
      /b2WeekHTML\(wp\[0\], wk\)/.test(bo) && /b2ChanHTML\(kc\)/.test(bo), 'the w: and k: branches');
    // D4: the line under the title says what couldn't be read
    const rb2 = fnS('renderBatches2');
    assert.ok(!/b2-bstrip|class="b2-band"|B2\.band\b|function b2BandEdge/.test(b2src), 'the separate Sales band is gone');
    assert.ok(/\|\| B2\.salesBad\)\) errs\.push\("Couldn't read the sales\."\)/.test(rb2), 'a block the page refused is said too');
    // D5: the look: lavender, dashed and glowing when scheduled, the amber strip warning, focus and selection; no red
    // D6: no money words in the model block either (the page block is checked above)
    assert.ok(!/price|dollar|revenue|\$\{?\s*usd|amount_usd/i.test(b2Src), 'the Batch V2 model shows pounds and units only, never dollars');
    // D7: the flow job reads the sales app's Sales-by-Type layout by position
    const arr = readFileSync(new URL('../ar-reports.html', import.meta.url), 'utf8');
    assert.ok(arr.includes('[a, ({Distru:0,Nabis:1,QuickBooks:2})[e.src]||0, b, e.d, e.u||0, e.su||0,'), "the flow job reads the Sales-by-Type layout; change it there too");
    // D8: the server drops a sales block whose keys name money
    const flowSql = readFileSync(new URL('../supabase/pipeline-flow.sql', import.meta.url), 'utf8');
    assert.ok(flowSql.includes("- 'sales'") && flowSql.includes('price|dollar|revenue'), 'pipeline_flow_save drops a sales block that names money');
    console.log(`batch V2 sales: ${SW.length} weeks, words like "${BT2.salesBubble('nabis', K('2026-11-09'))}", scheduled weeks dashed purple, bulk clipped at Metrc's copy, three rows or one folded, a 4-week panel; the sig rides the meta read; the server drops money keys`);
  }

  // the 25th distro hub (Gianni, 2026-11-16: "25th is the only company that sell packaged product to nabis/distru so we
  // should probably give it some prominence and make it visually clear that the product from the other companies is
  // transferred to it then it get's packaged then it's sold to nabis -> retailers"): BT2.hub regroups build()'s units for
  // the grows (H, drying, T) and the 25th distro (In per lot moved in, each lot's chain, pre-roll runs, To Nabis per
  // pickup), from the flow job's went.to_distro_by and went.nabis_by and the sheet's drops (made-up lots and rows)
  {
    const T = '2026-11-16', LTh = { n: 30, sent: 6, sent90: 7, nColl: 30, coll: 5 }, lnH = (n, l) => ({ name: n, license: l });
    const labH = (uid, o) => Object.assign({ metrc_uid: uid, sample_id: '', sent_date: null, collected: null, completed: null, result: null, product_type: 'Bulk Flower' }, o);
    let srH = 0;
    const rowH = (uid, item, strain, code, pk, o) => Object.assign({ sheet_row: ++srH, metrc_uid: uid, item, strain, batch_code: code, package_date: pk, status: 'DONE',
      total_units: null, budtender_units: null, harvest_date: null, finished: false }, o);
    // A 23rd RM2 10/29: moved in 11/8, 11/9, 11/10 (one In), picked up 11/10 and 11/13, a sample out, Jars 11/14. B 25th RM1 8/24: a
    // 0.6 lb sliver moved, picked up 10/27 + 10/28, a flower send 45 days on (a unit of its own). C 15th RMA 10/2: trim only moved.
    // D Olympic RM2 9/28: moved to Imperial's distro only. E 25th RM2 10/5: a FIL move and an unsaid one the same day, entries the
    // page can't read. F 25th RM1 4/20: two moves 5 days apart. G 23rd RM1 9/22: no lists. P 23rd RM3 10/7: still at the grow
    const lotsH = [
      flowLot('23RD|2|2026-10-29', 'TideBanger', '2026-11-08', 132, 85, { metrc_harvests: ['F2-TB-10292026'], left_grow_lb: 0, left_distro_lb: 85,
        went: { nabis: 17.1, to_distro: 85, to_distro_by: [['2026-11-08', 13.5, 0], ['2026-11-09', 14.2, 0], ['2026-11-10', 57.3, 0]],
          nabis_by: [['2026-11-10', 12.1, { jar: 1500 }, 1, 0], ['2026-11-13', 5, {}, 1, 0]] } }),
      flowLot('25TH|1|2026-08-24', 'Riptide', '2026-09-05', 110, 8.6, { metrc_harvests: ['F1-RT-08242026'], left_grow_lb: 0, left_distro_lb: 8.6,
        went: { nabis: 8.2, to_distro: 0.6, to_distro_by: [['2026-09-05', 0.6, 0]], nabis_by: [['2026-10-27', 5.2, { jar: 600 }, 1, 0], ['2026-10-28', 3, {}, 1, 0]] } }),
      flowLot('15TH|A|2026-10-02', 'Zangbanger', '2026-10-12', 80, 18.3, { metrc_harvests: ['A-ZB-10022026'], left_grow_lb: 0, left_distro_lb: 18.3,
        went: { to_distro_by: [['2026-10-12', 0, 4.2]] } }),
      flowLot('OLYMPIC|2|2026-09-28', 'Black Light', '2026-10-09', 138, 41.7, { metrc_harvests: ['F2-BL-09282026'], left_grow_lb: 0, left_distro_lb: 41.7,
        went: { to_distro_by: [['2026-10-09', 68.4, 0, 'IMP']] } }),
      flowLot('25TH|2|2026-10-05', 'Antidote', '2026-10-06', 58, 2, { metrc_harvests: ['F2-AN-10052026'], left_grow_lb: 0, left_distro_lb: 2,
        went: { to_distro_by: [['2026-10-15', 5.6, 0, 'FIL'], ['2026-10-15', 2, 0], 'bad', ['x', 5], null, ['2026-10-16', -3]],
          nabis_by: [['2026-10-28', 1.4, {}, 1, 0], ['2026-11-10', 2, {}, 1, 0], ['bad', 3], ['2026-11-11', 0], null] } }),
      flowLot('25TH|1|2026-04-20', 'Tide', '2026-04-27', 113, 0, { metrc_harvests: ['F1-TD-04202026'], went: { to_distro_by: [['2026-04-27', 6, 0], ['2026-05-02', 22, 0]] } }),
      flowLot('23RD|1|2026-09-22', 'Voodoo', '2026-10-04', 101, 18.5, { metrc_harvests: ['F1-VD-09222026'], left_grow_lb: 0, left_distro_lb: 18.5, went: {} }),
      flowLot('23RD|3|2026-10-07', 'Tea Party', '2026-10-18', 114.6, 114.6, { metrc_harvests: ['F3-TP-10072026'], left_grow_lb: 114.6, left_distro_lb: 0, went: {} })];
    const linksH = new Map([['FA', [lnH('F2-TB-10292026', 'L-S')]], ['FB', [lnH('F1-RT-08242026', 'L-F')]], ['PA', [lnH('F1-VD-09222026', 'L-S')]],
      ['PB', [lnH('F1-RT-08242026', 'L-F')]], ['PC', [lnH('A-ZB-10022026', 'L-I')]], ['PD', [lnH('F2-BL-09282026', 'L-O')]], ['PF', [lnH('A-ZB-10022026', 'L-I')]],
      ['PG', [lnH('F1-VD-09222026', 'L-S')]], ['PH', [lnH('F1-RT-08242026', 'L-F')]]]);
    // pre-rolls of three grows rolled 10/14, 10/14 and 10/15, sent 10/21, 10/21 and 10/22 (one fails); Olympic rolled 10/18 and 15th
    // 10/19 (not counted yet); 23rd and 25th planned 11/20 and 11/21
    const labsH = [labH('FA', { sent_date: '2026-11-12' }), labH('FB', { sent_date: '2026-10-20', completed: '2026-10-26', result: 'Pass' }),
      labH('PA', { product_type: 'Preroll', sent_date: '2026-10-21', completed: '2026-10-26', result: 'Pass' }),
      labH('PB', { product_type: 'Preroll', sent_date: '2026-10-21', completed: '2026-10-27', result: 'Pass' }),
      labH('PC', { product_type: 'Preroll', sent_date: '2026-10-22', completed: '2026-10-27', result: 'Fail' })];
    const packH = [rowH('FA', 'FLOWER', 'TideBanger', 'F2-TB-102926-S', '2026-11-14', { total_units: 1000, budtender_units: 100 }),
      rowH('PA', '1G Preroll', 'Voodoo', 'VD-92226-S-1', '2026-10-14', { total_units: 900 }), rowH('PB', '5PK', 'Riptide', 'RT-82426-F-5PK', '2026-10-14', { total_units: 300 }),
      rowH('PC', '1G Preroll', 'Zangbanger', 'ZB-10226-I-1', '2026-10-15', { total_units: 450 }), rowH('PD', '1G Preroll', 'Black Light', 'BL-92826-O-1', '2026-10-18', { total_units: 600 }),
      rowH('PF', '1G Preroll', 'Zangbanger', 'ZB-10226-I-1', '2026-10-19', { total_units: 500, status: 'PACKAGING' }),
      rowH('PG', '1G Preroll', 'Voodoo', 'VD-92226-S-1', '2026-11-20', { status: 'WAITING FOR LABELS' }), rowH('PH', '5PK', 'Riptide', 'RT-82426-F-5PK', '2026-11-21', { status: 'WAITING FOR LABELS' })];
    const evH = TRIMY.events([tr('I', '15TH', 'B', 'Oct 20', '2026-10-20', '2026-10-20', 30, 'Tide', 20000, 5000)]);   // a trim no harvest leads to
    const baseH = { weeks: [], rows: [], ev: evH, today: T, labs: labsH, links: linksH, turn: LTh, packRows: packH };
    const MH = BT2.build(Object.assign({ lots: lotsH }, baseH));
    // the sheet's pickups (coa: pickupCoa()'s state, from the page); Metrc's copy reads through 11/14
    const dropsH = [{ drop: 'Nov drop 2', date: '2026-11-12', coa: null }, { drop: 'Nov drop 3', date: '2026-11-15', coa: null }, { drop: 'Nov drop 4', date: '2026-11-16', coa: null },
      { drop: 'Dec drop 1', date: '2026-11-20', coa: 'tight', strains: ['TIDE', 'SMOOTHIE'] }, { drop: 'Dec drop 1b', date: '2026-11-21', coa: 'late' }, { drop: 'Dec drop 2', date: '2026-12-04', coa: 'ok' },
      { drop: 'Dec drop 3', date: '2026-12-10', coa: 'tight' }, { drop: 'Bad', date: 'soon', coa: 'late' }];
    const optH = { lots: lotsH, drops: dropsH, reach: '2026-11-14', today: T };
    const HB = BT2.hub(MH, optH);
    const hA = 'h:23RD|2|2026-10-29', hB = 'h:25TH|1|2026-08-24', hE = 'h:25TH|2|2026-10-05', hF = 'h:25TH|1|2026-04-20';
    const partIds = H => H.units.flatMap(u => u.ev.flatMap(g => g.parts ? g.parts.map(p => p.id) : [g.id]));
    // H1: the grows hold their harvests and trims only (the same units as sites(), in HUB_ORDER: 25th's grow last, right above
    // its distro); every send and pack is in exactly one unit of the distro, itself or as a run's part; sites() keeps its order
    assert.deepEqual([BT2.HUB_ORDER, HB.grow.map(G => G.site), MH.sites.map(L => L.site)], [['23RD', '15TH', 'OLYMPIC', '25TH'], ['23RD', '15TH', 'OLYMPIC', '25TH'], ['23RD', '25TH', '15TH', 'OLYMPIC']]);
    assert.ok(HB.grow.every(G => G.units.every(u => (u.h || u.t) && MH.sites.find(L => L.site === G.site).units.includes(u))), 'grow units: a harvest or a trim, the same objects');
    assert.deepEqual([HB.grow.reduce((a, G) => a + G.units.filter(u => u.h).length, 0), HB.grow.reduce((a, G) => a + G.units.filter(u => u.t).length, 0)], [MH.harvests.length, MH.trims.length],
      'every harvest and trim on a grow once');
    assert.ok(HB.grow.some(G => G.units.some(u => !u.h && u.t && u.t.id === 't:15TH|B|2026-10-20')), 'a trim no harvest leads to stays on its grow');
    assert.deepEqual(partIds(HB).sort(), [...MH.labs.groups.map(g => g.id), ...MH.packs.groups.map(g => g.id)].sort(), 'every send and pack in exactly one distro unit');
    assert.deepEqual(HB.units.map(u => [u.id, u.kind, u.site, u.sites, u.start, u.end]), [
      ['run:2026-10-14', 'run', null, ['23RD', '15TH', '25TH'], '2026-10-14', '2026-10-27'], ['run:2026-10-18', 'run', null, ['15TH', 'OLYMPIC'], '2026-10-18', '2026-10-19'],
      [`l:${hB}|2026-10-20`, 'own', '25TH', ['25TH'], '2026-10-20', '2026-10-26'], [hA, 'lot', '23RD', ['23RD'], '2026-11-12', '2026-11-18'],
      ['run:2026-11-20', 'run', null, ['23RD', '25TH'], '2026-11-20', '2026-11-21']], "a lot's chain (its send, then its Jars), runs, a send drawn apart");
    assert.deepEqual(HB.units.find(u => u.id === hA).ev.map(g => g.id), [`l:${hA}|2026-11-12`, `p:${hA}|2026-11-14`]);
    // the distro is always there: nothing built, nothing in it
    const H0 = BT2.hub(BT2.build({ weeks: [], rows: [], ev: null, today: T }), { today: T });
    assert.deepEqual([H0.grow.map(G => [G.site, G.units.length]), H0.units, H0.ins, H0.picks], [[['23RD', 0], ['15TH', 0], ['OLYMPIC', 0], ['25TH', 0]], [], [], []]);
    // H2: the lists regroup nothing. Without went.to_distro_by and went.nabis_by (an older job, or signed out of them) the
    // harvests, trims, sends, packs and every unit's ev are the same (the To Nabis release's rule), and so are the hub's units
    const stripH = L => Object.assign({}, L, { went: Object.fromEntries(Object.entries(L.went || {}).filter(([k]) => k !== 'nabis_by' && k !== 'to_distro_by')) });
    const M0h = BT2.build(Object.assign({ lots: lotsH.map(stripH) }, baseH)), H0h = BT2.hub(M0h, Object.assign({}, optH, { lots: lotsH.map(stripH) }));
    const shapeH = X => [X.harvests.map(h => [h.id, h.trim || '']), X.trims.map(t => t.id), X.labs.groups.map(g => [g.id, g.hid, g.own]), X.packs.groups.map(g => [g.id, g.own, g.after, g.ride]),
      X.sites.flatMap(L => L.units.map(u => [u.id, u.ev.map(g => g.id)]))];
    assert.deepEqual(shapeH(M0h), shapeH(MH), 'the lists never move anything else');
    assert.deepEqual(H0h.units, HB.units, "moves and pickups regroup nothing in the distro's work lane");
    assert.deepEqual(BT2.hub(MH, Object.assign({}, optH, { lots: [] })).units, HB.units);
    assert.deepEqual([H0h.ins.length, H0h.picks.filter(g => g.state === 'done').length], [0, 0], 'no lists: no In and no Metrc pickup');
    // H3: pre-roll runs. Three grows' pre-rolls rolled within 2 days: one bubble with a square per grow, pounds added; their sends
    // within 2 days: one Test and one COA (the last results day; a fail among them says so); 10/18 starts a run of its own
    const run1 = HB.units.find(u => u.id === 'run:2026-10-14'), [rp, rs] = run1.ev, prOf = id => MH.packs.groups.find(g => g.id === id);
    assert.deepEqual([rp.id, rp.type, rp.kind, rp.sites, rp.parts.map(p => p.id), rp.day, rp.dayTo, rp.state, rp.units['1g'], rp.units['5pk']],
      ['p:pr|2026-10-14', 'pack', 'preroll', ['23RD', '15TH', '25TH'], ['p:pr:23RD|2026-10-14', 'p:pr:25TH|2026-10-14', 'p:pr:15TH|2026-10-15'], '2026-10-14', '2026-10-15', 'done', 1350, 300]);
    assert.ok(Math.abs(rp.lb - (900 + 300 * 3.5 + 450) / 453.59237) < 1e-9 && Math.abs(rp.lb - rp.parts.reduce((a, p) => a + p.lb, 0)) < 1e-9, 'pounds added');
    assert.deepEqual([BT2.runBubble(rp), BT2.runBubble(rp, 1), BT2.packClass(rp)], ['Pre-rolls: 5 lbs', 'PR', 'b2-pk']);
    assert.deepEqual([rs.id, rs.type, rs.kind, rs.own, rs.sent, rs.at, rs.state, rs.n, rs.nFail, rs.parts.length, rs.sites],
      ['l:pr|2026-10-21', 'lab', 'preroll', true, '2026-10-21', '2026-10-27', 'back', 3, 1, 3, ['23RD', '15TH', '25TH']]);
    assert.deepEqual([BT2.labBubble('s', rs), BT2.labBubble('s', rs, true), BT2.labBubble('c', rs), BT2.labBubble('c', rs, true), BT2.labClass('s', rs), BT2.labClass('c', rs)],
      ['Test: Pre-rolls', 'Test: PR', 'COA: Pre-rolls · 1 fail', 'COA: PR · 1 fail', 'b2-ls', 'b2-lc warn'], 'one send, its words and amber from its parts');
    // a part not counted yet, or still to come: no number (every part needs its pounds), dashed; to come, the purple glow
    const r2 = HB.units.find(u => u.id === 'run:2026-10-18').ev[0], r3 = HB.units.find(u => u.id === 'run:2026-11-20').ev[0];
    assert.deepEqual([r2.parts.map(p => p.id), r2.state, BT2.runBubble(r2), BT2.packClass(r2), prOf('p:pr:OLYMPIC|2026-10-18').nCounted > 0],
      [['p:pr:OLYMPIC|2026-10-18', 'p:pr:15TH|2026-10-19'], 'pending', 'Pre-rolls', 'b2-pk plan', true]);
    assert.deepEqual([r3.id, r3.state, BT2.runBubble(r3), BT2.packClass(r3)], ['p:pr|2026-11-20', 'plan', 'Pre-rolls', 'b2-pk plan fut']);
    // a grow whose unit also holds an earlier roll (23rd rolled 10/1 and 10/4 and sent 10/8; 15th rolled 10/4 and sent 10/8):
    // one run, the same-day rolls one bubble with two squares, the same-day sends one Test and one COA (the 7/10 + 7/13 case)
    {
      const lnJ = new Map([['QA', [lnH('F1-VD-09102026', 'L-S')]], ['QB', [lnH('F1-VD-09102026', 'L-S')]], ['QC', [lnH('A-ZB-09122026', 'L-I')]]]);
      const labJ = [labH('QA', { product_type: 'Preroll', sent_date: '2026-10-08', completed: '2026-10-14', result: 'Pass' }),
        labH('QB', { product_type: 'Preroll', sent_date: '2026-10-08', completed: '2026-10-14', result: 'Pass' }),
        labH('QC', { product_type: 'Preroll', sent_date: '2026-10-08', completed: '2026-10-13', result: 'Pass' })];
      const pkJ = [rowH('QA', '1G Preroll', 'Voodoo', 'VD-91026-S-1', '2026-10-01', { total_units: 400 }), rowH('QB', '1G Preroll', 'Voodoo', 'VD-91026-S-1', '2026-10-04', { total_units: 300 }),
        rowH('QC', '1G Preroll', 'Zangbanger', 'ZB-91226-I-1', '2026-10-04', { total_units: 200 })];
      const lotJ = [flowLot('23RD|1|2026-09-10', 'Voodoo', '2026-09-20', 100, 10, { metrc_harvests: ['F1-VD-09102026'] }), flowLot('15TH|A|2026-09-12', 'Zangbanger', '2026-09-22', 80, 8, { metrc_harvests: ['A-ZB-09122026'] })];
      const MJ = BT2.build({ lots: lotJ, weeks: [], rows: [], ev: null, today: T, labs: labJ, links: lnJ, turn: LTh, packRows: pkJ }), HJ = BT2.hub(MJ, { today: T });
      const runsJ = HJ.units.filter(u => u.kind === 'run');
      assert.ok(MJ.sites.find(L => L.site === '23RD').units.some(u => u.start === '2026-10-01' && u.ev.some(g => g.type === 'pack' && g.day === '2026-10-04')), "23rd's unit starts on its earlier roll");
      assert.equal(runsJ.length, 1, 'one run, not two');
      const pk4 = runsJ[0].ev.filter(g => g.type === 'pack' && g.day === '2026-10-04'), s8 = runsJ[0].ev.filter(g => g.type === 'lab');
      assert.deepEqual([runsJ[0].id, pk4.map(g => [g.id, g.sites]), s8.map(g => [g.id, g.sites, g.parts.length])],
        ['run:2026-10-01', [['p:pr|2026-10-04', ['23RD', '15TH']]], [['l:pr|2026-10-08', ['23RD', '15TH'], 2]]]);
    }
    // the run's send ranks its parts as labGroups ranks a send's samples: one still at the lab makes the COA a projection,
    // with none out a result back wins over one gone quiet (flagged "not all" on the COA)
    const gp = o => Object.assign({ type: 'lab', kind: 'preroll', own: true, items: [], n: 1, nBack: 0, nOut: 0, nFail: 0, nQuiet: 0, nStale: 0, sent: '2026-10-21', sentTo: '2026-10-21',
      plan: false, back: '', backFirst: '', orders: [], strains: [], exp: null, state: 'back', at: '', quietOk: true }, o);
    const pr2 = (a, b) => BT2.hub({ sites: [{ site: '23RD', units: [{ id: 'l:pr:23RD|x', site: '23RD', h: null, t: null, ev: [a], start: a.sent, end: a.at || a.sent }] },
      { site: '25TH', units: [{ id: 'l:pr:25TH|x', site: '25TH', h: null, t: null, ev: [b], start: b.sent, end: b.at || b.sent }] }], lots: [] }, {}).units[0].ev[0];
    const q1 = pr2(gp({ id: 'a', state: 'back', back: '2026-10-26', at: '2026-10-26', nBack: 1 }), gp({ id: 'b', state: 'due', at: '2026-11-18', nOut: 1 }));
    assert.deepEqual([q1.state, q1.at, BT2.labClass('c', q1)], ['due', '2026-11-18', 'b2-lc plan fut']);
    const q2 = pr2(gp({ id: 'a', state: 'back', back: '2026-10-26', at: '2026-10-26', nBack: 1 }), gp({ id: 'b', state: 'quiet', nQuiet: 1, nStale: 1, quietOk: false }));
    assert.deepEqual([q2.state, q2.at, q2.partBack, BT2.labBubble('s', q2), BT2.labBubble('c', q2), BT2.labClass('c', q2)], ['back', '2026-10-26', true, 'Test: Pre-rolls', 'COA: Pre-rolls · not all', 'b2-lc warn']);
    // H4: In. Moves of a lot within 3 days: one In on the first day, its pounds added; under 1 lb, trim only, or to Imperial's
    // distro: none; a move that doesn't say where counts with one that says FIL; two moves 5 days apart: two
    assert.deepEqual(HB.ins.map(g => [g.id, g.site, g.room, g.day, g.dayTo, +g.lb.toFixed(1), g.moves.length]), [
      [`i:${hF}|2026-04-27`, '25TH', '1', '2026-04-27', '2026-04-27', 6, 1], [`i:${hF}|2026-05-02`, '25TH', '1', '2026-05-02', '2026-05-02', 22, 1],
      [`i:${hE}|2026-10-15`, '25TH', '2', '2026-10-15', '2026-10-15', 7.6, 2], [`i:${hA}|2026-11-08`, '23RD', '2', '2026-11-08', '2026-11-10', 85, 3]]);
    const iA = HB.ins.find(g => g.hid === hA);
    assert.deepEqual([iA.type, iA.tid, iA.lots.map(L => L.lot_id), BT2.inClass(iA)], ['in', MH.lots.find(l => l.hid === hA).tid, ['23RD|2|2026-10-29'], 'b2-in'], "the lot's trim, its rows, cyan");
    assert.deepEqual(BT2.lotDays(lotsH.filter(L => L.site === 'OLYMPIC')).moves, [{ d: '2026-10-09', lb: 68.4, trim: 0, to: 'IMP' }], "a move to Imperial's distro stays in the lot's days, for its card");
    // only flower moves set an In's days and pounds: a trim-only move 3 days before never moves its day, one between two flower
    // moves 6 days apart never joins them, one with no In near makes none; trim counts only when said FIL (in 2026 every trim
    // move went to Imperial's distro; today's job doesn't say where): trim that doesn't say where is the In's unsaid (made-up)
    const inP = by => BT2.inGroups({ sites: [{ site: '15TH', units: [{ id: 'h:P', site: '15TH', h: { id: 'h:P', room: 'A' }, t: null, ev: [] }] }],
      lots: [{ hid: 'h:P', tid: '', row: { lot_id: 'P', went: { to_distro_by: by } } }] }).map(g => [g.day, g.dayTo, g.lb, +g.trim.toFixed(1), g.moves.map(m => m.d), g.unsaid.map(m => [m.d, m.trim])]);
    assert.deepEqual(inP([['2026-11-05', 0, 20], ['2026-11-08', 30, 0]]), [['2026-11-08', '2026-11-08', 30, 0, ['2026-11-08'], [['2026-11-05', 20]]]]);
    assert.deepEqual(inP([['2026-11-05', 0, 20, 'FIL'], ['2026-11-08', 30, 0, 'FIL']]), [['2026-11-08', '2026-11-08', 30, 20, ['2026-11-05', '2026-11-08'], []]]);
    assert.deepEqual(inP([['2026-11-01', 10, 0], ['2026-11-04', 0, 5, 'FIL'], ['2026-11-07', 30, 0]]),
      [['2026-11-01', '2026-11-01', 10, 5, ['2026-11-01', '2026-11-04'], []], ['2026-11-07', '2026-11-07', 30, 0, ['2026-11-07'], []]]);
    assert.deepEqual(inP([['2026-11-01', 10, 0], ['2026-11-09', 0, 5, 'FIL'], ['2026-11-12', 0, 4]]), [['2026-11-01', '2026-11-01', 10, 0, ['2026-11-01'], []]]);
    assert.deepEqual(inP([['2026-06-19', 29, 0], ['2026-06-22', 2, 45.8], ['2026-06-24', 0, 3]]), [['2026-06-19', '2026-06-22', 31, 0, ['2026-06-19', '2026-06-22'], [['2026-06-22', 45.8], ['2026-06-24', 3]]]],
      "trim on a move that doesn't say where isn't the In's");
    {
      const inCard = b2src.slice(b2src.indexOf('function b2InHTML('), b2src.indexOf('const B2_COA ='));
      assert.ok(inCard.includes("m.to === 'FIL' && m.trim >= 0.05 ?") && /g\.unsaid && g\.unsaid\.length\) rows\.push\(b2Row\('Trim moved'/.test(inCard) && !/Sold bulk from the grow/.test(inCard),
        "the In card: trim on its Moves row only when said FIL, unsaid trim on its own row; went.bulk is every license's ('Sold bulk')");
    }
    // lotDays (the To Nabis release's): pickups merged by day over a harvest's lots, entries the page can't read dropped
    const LE1 = { went: { nabis_by: [['2026-10-27', 8, { jar: 1000 }, 1, 0]] } }, LE2 = { went: { nabis_by: [['2026-10-27', 3, { '5pk': 400 }, 1, 0], ['2026-11-03', 1, {}, 1, 1], ['x', 5],
      ['2026-11-04', -1], null, ['2026-11-05', 'abc'], ['2026-11-06', 0.5, null, 'z', null]] } };
    assert.deepEqual(BT2.lotDays([LE1, LE2]).picks.map(p => [p.d, p.lb, p.u, p.m, p.sh]),
      [['2026-10-27', 11, { jar: 1000, '5pk': 400 }, 1, 0], ['2026-11-03', 1, {}, 1, 1], ['2026-11-06', 0.5, {}, 0, 0]]);
    assert.deepEqual(BT2.lotDays([{ went: { nabis_by: 'x', to_distro_by: [['2026-10-01', 0, 0], ['2026-10-02', 0, 2]] } }, null, {}]), { picks: [], moves: [{ d: '2026-10-02', lb: 0, trim: 2, to: '' }] });
    // H5: To Nabis. Pickups on days in a row are one (10/27 + 10/28), 11/10 and 11/13 are two; by lot; then the sheet's pickups
    // after Metrc's copy: within 2 days of one it has (11/15), nothing; today, on the sheet only (dashed); after today, planned
    // (the purple glow), days in a row joined with the worst lab risk; before the copy's last day, nothing; a bad day, nothing
    assert.deepEqual(HB.picks.map(g => [g.id, g.state, g.day, g.dayTo, g.lb == null ? null : +g.lb.toFixed(1), g.by.map(p => [p[0], +p[1].toFixed(1)]), g.drops, g.coa]), [
      ['n:2026-10-27', 'done', '2026-10-27', '2026-10-28', 9.6, [['25TH|1|2026-08-24', 8.2], ['25TH|2|2026-10-05', 1.4]], [], null],
      ['n:2026-11-10', 'done', '2026-11-10', '2026-11-10', 14.1, [['23RD|2|2026-10-29', 12.1], ['25TH|2|2026-10-05', 2]], [], null],
      ['n:2026-11-13', 'done', '2026-11-13', '2026-11-13', 5, [['23RD|2|2026-10-29', 5]], [], null],
      ['n:plan|2026-11-16', 'sheet', '2026-11-16', '2026-11-16', null, [], ['Nov drop 4'], null],
      ['n:plan|2026-11-20', 'plan', '2026-11-20', '2026-11-21', null, [], ['Dec drop 1', 'Dec drop 1b'], 'late'],
      ['n:plan|2026-12-04', 'plan', '2026-12-04', '2026-12-04', null, [], ['Dec drop 2'], null],
      ['n:plan|2026-12-10', 'plan', '2026-12-10', '2026-12-10', null, [], ['Dec drop 3'], 'tight']]);
    assert.deepEqual(HB.picks.find(g => g.id === 'n:2026-11-10').u, { jar: 1500 }, 'units added');
    assert.deepEqual(BT2.pickGroups(lotsH, Object.assign({}, optH, { reach: '' })).filter(g => g.state !== 'done').map(g => g.id), ['n:plan|2026-11-20', 'n:plan|2026-12-04', 'n:plan|2026-12-10'],
      "Metrc's copy not known: only what is still to come");
    // the whole license's pickups by day (once the job sends them): a day's pounds are the whole pickup, the rest on no lot
    const wh = BT2.pickGroups(lotsH, { whole: [['2026-11-10', 15, 2000], ['bad', 4]], today: T }).find(g => g.id === 'n:2026-11-10');
    assert.deepEqual([wh.lb, +wh.lot.toFixed(1), +wh.notLot.toFixed(1), wh.wu], [15, 14.1, 0.9, 2000]);
    // a pickup today and one tomorrow: today's stays on the sheet only, tomorrow's is still to come (the glow, its lab risk)
    assert.deepEqual(BT2.pickGroups([], { today: T, reach: '2026-11-14', drops: [{ drop: 'D1', date: '2026-11-16', coa: null }, { drop: 'D2', date: '2026-11-17', coa: 'late' }] })
      .map(g => [g.id, g.state, g.day, g.dayTo, g.coa, BT2.pickBubble(g), BT2.pickClass(g)]),
      [['n:plan|2026-11-16', 'sheet', '2026-11-16', '2026-11-16', null, 'To Nabis', 'b2-np plan'], ['n:plan|2026-11-17', 'plan', '2026-11-17', '2026-11-17', 'late', 'To Nabis · COA not back', 'b2-np plan fut warn']],
      "a pickup today never takes tomorrow's glow and lab check");
    // a planned pickup names the strains its drops' testing lines name (Gianni, 2026-11-23: "Tidy Canvas first"), sorted,
    // each once, with the worst lab risk of its drops; a drop the sheet names no strains for adds none
    assert.deepEqual(BT2.pickGroups([], { today: T, reach: '2026-11-14', drops: [{ drop: 'D1', date: '2026-11-20', coa: 'tight', strains: ['SMOOTHIE', 'TIDE'] },
      { drop: 'D2', date: '2026-11-21', coa: null, strains: ['TIDE', 'NEBULA'] }, { drop: 'D3', date: '2026-11-25', coa: null }] }).map(g => [g.id, g.drops, g.strains, g.coa, g.chk]),
      [['n:plan|2026-11-20', ['D1', 'D2'], ['NEBULA', 'SMOOTHIE', 'TIDE'], 'tight', 'tight'], ['n:plan|2026-11-25', ['D3'], [], null, null]], "a planned pickup's strains: its drops' testing lines, each once; chk is the whole check, null when no drop was checked");
    assert.deepEqual(BT2.pickGroups([], { today: T, reach: '2026-11-14', drops: [{ drop: 'D1', date: '2026-11-20', coa: 'ok' }, { drop: 'D2', date: '2026-11-21', coa: null }, { drop: 'D3', date: '2026-11-25', coa: 'in' }] }).map(g => [g.coa, g.chk]),
      [[null, 'unknown'], [null, 'in']], 'a drop not checked beside one that is: unknown, never On track');
    // a lot's share of a blend carries pounds and no units: the group says how much (its card's Units row says what it covers)
    const shG = BT2.pickGroups([{ lot_id: 'X', went: { nabis_by: [['2026-11-03', 6, { jar: 300 }, 1, 0], ['2026-11-04', 2.5, {}, 1, 2.5]] } }], { today: T })[0];
    assert.deepEqual([shG.id, shG.lb, shG.sh, shG.wu, shG.u], ['n:2026-11-03', 8.5, 2.5, null, { jar: 300 }]);
    assert.deepEqual(HB.picks.map(g => g.sh), [0, 0, 0, 0, 0, 0, 0]);
    {
      const pkCard = b2src.slice(b2src.indexOf('function b2PickHTML('), b2src.indexOf('function b2RunHTML('));
      assert.ok(/g\.sh >= 0\.05 \? `\$\{lb1\(g\.sh\)\} lb in blends has no units here`/.test(pkCard) && /if \(g\.wu != null\) rows\.push\(b2Row\('Units'/.test(pkCard) && /else if \(U\) rows\.push\(b2Row\('Units', esc\(U\) \+ \(bl \?/.test(pkCard),
        "a pickup's Units row: the whole pickup's units, else the lots' with what blends carry");
    }
    // H6: the words (every number followed by a word, never "packaged", "left" only on T and the On hand column) and classes
    assert.deepEqual([0, 1, 2, 3].map(l => BT2.inBubble({ room: '2', lb: 85.2 }, l)), ['RM2: 85 lbs in', 'RM2: 85 lbs', 'RM2', ''], 'In, after its grow\'s badge');
    assert.equal(BT2.inBubble({ room: '', lb: 1.2 }), 'RM?: 1 lbs in');
    const pkD = { state: 'done', lb: 43.9 }, pkP = r => ({ state: 'plan', lb: null, coa: r }), pkS = { state: 'sheet', lb: null, coa: 'late' };
    assert.deepEqual([0, 1, 2].map(l => BT2.pickBubble(pkD, l)), ['To Nabis: 44 lbs', 'To Nabis', 'N']);
    assert.deepEqual(['tight', 'late', 'failed', 'ok', null].map(r => BT2.pickBubble(pkP(r))), ['To Nabis · COA tight', 'To Nabis · COA not back', 'To Nabis · COA failed', 'To Nabis', 'To Nabis']);
    assert.deepEqual([BT2.pickBubble(pkP('tight'), 1), BT2.pickBubble(pkS), BT2.pickBubble({ state: 'done', lb: 0.3 })], ['To Nabis', 'To Nabis', 'To Nabis: <1 lbs']);
    assert.deepEqual([BT2.inClass(), BT2.pickClass(pkD), BT2.pickClass(pkS), BT2.pickClass(pkP(null)), BT2.pickClass(pkP('tight')), BT2.pickClass(pkP('ok'))],
      ['b2-in', 'b2-np', 'b2-np plan', 'b2-np plan fut', 'b2-np plan fut warn', 'b2-np plan fut'], 'cyan; planned dashed with the purple glow; a lab risk amber');
    // the out rows and the grow strips' bulk: Nabis sold alone, Nabis and Distru folded, a grow's own bulk (made-up weeks;
    // Metrc's copy reads through 11/12; 11/16 holds scheduled Nabis lines)
    const SH = BT2.salesWeeks({ v: 1, sig: 'h1', at: { bulk_to: '2026-11-12' }, weeks: [
      { w: '2026-11-02', n: { lb: 13 }, d: { lb: 11 }, b: { lb: 40.2, trim: 3, site: [['23RD', 40.2]], tsite: [['25TH', 3]], buyer: [] } },
      { w: '2026-11-09', n: { lb: 0.3 }, b: { lb: 8, site: [['23RD', 7], ['DISTRO', 1]], tsite: [['23RD', 12.4]] } },
      { w: '2026-11-16', n: { lb: 10 }, ns: { lb: 7 }, d: { lb: 3 }, b: { lb: 9, site: [['25TH', 9]] } }] }, T);
    const KH = w => SH.find(k => k.w === w), wds = (ch, k, s) => [0, 1, 2].map(n => BT2.salesBubble(ch, k, n, s));
    const k2 = KH('2026-11-02'), k9 = KH('2026-11-09'), k16 = KH('2026-11-16');
    assert.deepEqual([wds('sold', k2), wds('stores', k2), wds('bulk', k2, '23RD'), wds('bulk', k2, '25TH'), wds('bulk', k2, 'OLYMPIC')],
      [['Nabis: 13 sold', 'N: 13 sold', 'N'], ['N 13 · D 11 lbs', '24 lbs', ''], ['Bulk: 40 sold', 'B: 40 sold', 'B'], ['Bulk: 3 trim', 'B: 3 trim', 'B'], ['', '', '']]);
    assert.deepEqual([wds('sold', k9), wds('stores', k9), wds('bulk', k9, '23RD')], [['Nabis: <1 sold', 'N: <1 sold', 'N'], ['N <1 lbs', '<1 lbs', ''], ['Bulk: 7 sold · 12 trim', 'B: 7 sold', 'B']]);
    assert.deepEqual(wds('bulk', k9, 'DISTRO'), ['Bulk: 1 sold', 'B: 1 sold', 'B'], "bulk sold out of our distros (Metrc's origin DISTRO): the 25th distro's strip");
    assert.deepEqual([wds('sold', k16), wds('stores', k16), wds('bulk', k16, '25TH')], [['Nabis: ≈17 sold', 'N: ≈17 sold', 'N'], ['N ≈17 · D 3 lbs', '≈20 lbs', ''], ['', '', '']],
      "scheduled: about; bulk past Metrc's copy: none");
    assert.deepEqual([BT2.salesClass('sold', k2), BT2.salesClass('stores', k2), BT2.salesClass('bulk', k2), BT2.salesClass('sold', k16), BT2.salesClass('stores', k16), BT2.salesClass('distru', k16)],
      ['b2-wk', 'b2-wk all', 'b2-wk b2-bk', 'b2-wk plan fut', 'b2-wk all plan fut', 'b2-wk']);
    assert.equal(BT2.salesBubble('bulk', k2), 'Bulk: 40 sold · 3 trim', 'without a site: the whole week, as before');
    const wH = [...HB.ins.flatMap(g => [0, 1, 2, 3].map(l => BT2.inBubble(g, l))), ...HB.picks.flatMap(g => [0, 1, 2].map(l => BT2.pickBubble(g, l))),
      ...HB.units.flatMap(u => u.ev.filter(g => g.run && g.type === 'pack').flatMap(g => [BT2.runBubble(g), BT2.runBubble(g, 1)])),
      ...SH.flatMap(k => [...['sold', 'stores'].flatMap(ch => wds(ch, k)), ...['23RD', '25TH'].flatMap(s => wds('bulk', k, s))])].filter(Boolean);
    assert.ok(wH.length > 40 && wH.every(w => !/\d/.test(w.replace(/RM[0-9A-Z?]+/g, '').replace(/[≈<]?[\d,]+ (in|sold|trim|lbs|·)/g, ''))), 'every number is followed by a word: ' + wH.join(' | '));
    assert.ok(wH.every(w => !/packag|\bleft\b|—|price|dollar|revenue|\$/i.test(w)), 'never "packaged", never "left", no em dash, pounds only');
    // H7: the On hand column by place: what is still at each grow and at our distros adds up to what is at our licenses
    const ohG = BT2.onHand(MH.lots, T, { key: 'left_grow_lb', today: T }), ohD = BT2.onHand(MH.lots, T, { key: 'left_distro_lb', today: T }), ohL = BT2.onHand(MH.lots, T, { today: T });
    assert.ok(Math.abs(ohG.total + ohD.total - ohL.total) < 0.1 && Math.abs(ohL.total - 288.7) < 0.1, `grow ${ohG.total} + distro ${ohD.total} = ${ohL.total}`);
    assert.deepEqual([ohG.chips.map(BT2.chipText), ohD.chips.map(BT2.chipText)],
      [['RM3 10/7 · 115 lb'], ['RM1 8/24 · 9 lb', 'RM1 9/22 · 19 lb', 'RM2 9/28 · 42 lb', 'RMA 10/2 · 18 lb', 'RM2 10/29 · 85 lb', '+1 small · 2 lb']], 'the chips read as before');
    assert.deepEqual(['left_grow_lb', 'left_distro_lb', undefined].map(k => BT2.leftAt(lotsH[7], T, k)), [114.6, 0, 114.6]);
    // H8: the hub's rows: the In band takes the rows its words need (up to 3, else one of shorter words), the out band 3; under
    // 26px a track, the out band folds to 2, then the In band moves into the distro's strip; 24 to 40px; a phone scrolls
    assert.deepEqual([[522, 14, 2], [498, 14, 2], [422, 14, 2], [412, 14, 2], [522, 14, 3], [522, 14, 4], [330, 14, 2], [300, 14, 2, true], [900, 14, 0]].map(a => BT2.hubRows(...a)), [
      { inN: 2, outN: 3, TH: 28 }, { inN: 2, outN: 3, TH: 27 }, { inN: 0, outN: 2, TH: 26 }, { inN: 0, outN: 2, TH: 26 }, { inN: 3, outN: 3, TH: 27 }, { inN: 1, outN: 3, TH: 30 },
      { inN: 0, outN: 1, TH: 24 }, { inN: 2, outN: 3, TH: 30 }, { inN: 0, outN: 3, TH: 40 }]);
    // the panels: the 4 full weeks before the week holding today (10/19 to 11/15): moved in, Metrc's pickups, Nabis sold, Distru
    const P4 = BT2.hub4w(HB, SH, T);
    assert.deepEqual([P4.from, P4.to, +P4.in.toFixed(1), +P4.pick.toFixed(1), +P4.nabis.toFixed(1), P4.distru, +P4.stores.toFixed(1)], ['2026-10-19', '2026-11-15', 85, 28.7, 13.3, 11, 24.3]);
    // H9: words at the box's edges: under the On hand column they start right of it (never wider: when that bites, no
    // words); across the right edge the longest words that fit what is in view; neither: null
    const wdE = t => t.length * 7, TE = ['Nabis: 26 in · 10 sold', 'N: 10 sold', 'N'];
    assert.deepEqual([[140, 1000], [160, 1000], [50, 250], [50, 108], [50, 105], [140, 250], [290, null]].map(([l, r]) => BT2.edgeWords(100, 200, l, r, TE, wdE, 7)), [
      { side: 'left', hidden: 40, padL: 47, text: 'Nabis: 26 in · 10 sold' }, { side: 'left', hidden: 60, padL: 67, text: 'N: 10 sold' },
      { side: 'right', hidden: 0, padL: null, text: 'N: 10 sold' }, { side: 'right', hidden: 0, padL: null, text: 'N' }, { side: 'right', hidden: 0, padL: null, text: '' },
      { side: 'both', hidden: 40, padL: 47, text: 'N: 10 sold' }, { side: 'left', hidden: 190, padL: 191, text: '' }]);
    const cl = BT2.edgeWords(100, 200, 290, null, TE, () => 1, 7);
    assert.ok(cl.hidden > 200 - 2 * 7 && cl.text === '' && cl.padL <= 200 - 7 - 2, 'the clamp: a bubble almost all under the column keeps its width and shows no words');
    assert.deepEqual([[90, 400], [300, 400], [null, 100], [null, null]].map(([l, r]) => BT2.edgeWords(100, 200, l, r, TE, wdE, 7)), [null, null, null, null]);
    assert.ok(!/price|dollar|revenue|\$\{?\s*usd|amount_usd/i.test(b2Src), 'the hub model: pounds and units only');
    // H10: the page's cards (the Canvas's cards open them: the Distru, week and pickup cards)
    const fnH = name => { const i = html.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return html.slice(i, html.indexOf('\n}\n', i) + 2); };
    assert.ok(/Nothing is transferred to a company called Distru: it is the software our 25th distro runs\./.test(fnH('b2WeekHTML')), "the Distru card says what Distru is");
    // "In" is a move into the 25th distro only: Nabis's pickups are "To Nabis" on the week card and the 2026 table
    assert.ok(!/b2Row\('In',/.test(fnH('b2WeekHTML')) && /b2Row\('To Nabis', ok\(N\.in\)/.test(fnH('b2WeekHTML')) && /ch === 'nabis' \? \['To Nabis', 'Sold', 'Scheduled'\]/.test(fnH('b2ChanHTML')) &&
      /the whole pickup is the row above/.test(fnH('b2WeekHTML')), "Nabis's pickups are To Nabis; the lots' sum says when it differs from the whole");
    // a pickup is not a sale, and the week's trim and buyers are all our licenses'
    const rbH = fnH('renderBatches2');
    assert.ok(/\$\('b2-sentence'\)\.textContent = errs\.join\(' '\);/.test(rbH) && !/which ships to Nabis and stores/.test(rbH) && !/sells to Nabis/.test(rbH) && html.includes('.b2-sentence:empty{display:none}'),
      "no summary sentence (Gianni, 2026-11-17: \"this stuff is just clutter please remove\"): the line says only what couldn't be read");
    assert.ok(!/every grow that week|the whole week, every grow/.test(fnH('b2BulkWeekHTML')) && /all our licenses that week, the distros included/.test(fnH('b2BulkWeekHTML')), "a grow's bulk card: the week's trim is every license's");
    const hcss = html.slice(html.indexOf('/* Batch V2 (beta'), html.indexOf('/* Batch V2 end */'));
    // H11: Flow (Gianni, 2026-11-17: "a very intuitive visualizer for the pipeline of from harvest to retailer", stage
    // columns where a click traces a chain). The Timeline's own units by step, one row per lot, newest on top; pounds on a
    // link only where the data holds them for that pair; nothing reaches stores. Lot A here also sold 47 lb in bulk, sent
    // 9.5 lb out by Distru and 0.4 lb to labs, and Metrc counts 1.2 lb more out than came in.
    {
      const lotsB = lotsH.map(L => L.lot_id === '23RD|2|2026-10-29' ? Object.assign({}, L, { went: Object.assign({}, L.went, { bulk: { 'Buyer X': 47 }, distru: 9.5, labs: 0.4, unexplained: -1.2 }) }) : L);
      const MB = BT2.build(Object.assign({ lots: lotsB }, baseH)), HBb = BT2.hub(MB, Object.assign({}, optH, { lots: lotsB }));
      const FA = BT2.flowView(MB, HBb, { today: T, scope: 'all', wet: () => 700 }), FR = BT2.flowView(MB, HBb, { today: T, scope: 'recent', wet: () => 700 });
      const ids = FA.nodes.map(n => n.id), nA = id => FA.nodes.find(n => n.id === id), out = id => FA.links.filter(e => e.a === id).map(e => [e.b, e.lb, e.kind]);
      const tA = 't:23RD|2|2026-11-08|metrc', iA = `i:${hA}|2026-11-08`, lA = `l:${hA}|2026-11-12`, pA = `p:${hA}|2026-11-14`, hG = 'h:23RD|1|2026-09-22', hD = 'h:OLYMPIC|2|2026-09-28', hC = 'h:15TH|A|2026-10-02';
      assert.equal(new Set(ids).size, ids.length, 'every Flow node has its own id');
      assert.ok(FA.links.every(e => ids.includes(e.a) && ids.includes(e.b) && FA.nodes.find(n => n.id === e.a).col < FA.nodes.find(n => n.id === e.b).col), 'every link joins two nodes and runs left to right');
      // rows: newest harvest on top; All 2026 has every grow unit; the default leaves out a finished lot older than 90 days
      // never a lot that still holds 5 lb or more; planned work shows as far ahead as the sheet goes (no 21-day cut since 2026-11-23)
      assert.deepEqual(FA.rows.map(I => I.key), [hA, 't:15TH|B|2026-10-20', 'h:23RD|3|2026-10-07', hE, hC, hD, hG, hB, hF]);
      assert.deepEqual([FA.nrows, FR.nrows, FR.rows.some(I => I.key === hF), FR.rows.filter(I => I.left >= BT2.FLOW_KEEP).length, FA.rows.filter(I => I.left >= BT2.FLOW_KEEP).length], [9, 8, false, 6, 6]);
      assert.deepEqual([ids.includes('n:plan|2026-12-10'), FR.nodes.some(n => n.id === 'n:plan|2026-12-10'), FR.nodes.some(n => n.id === 'n:plan|2026-12-04')], [true, true, true]);
      assert.deepEqual([BT2.FLOW_DAYS, BT2.FLOW_KEEP, BT2.FLOW_OLD, 'FLOW_AHEAD' in BT2], [90, 5, 30, false]);
      // lot A's row: one node a step, on the same row; the Timeline's own ids (so its cards open as they are)
      assert.deepEqual([hA, tA, iA, lA, pA].map(id => { const n = nA(id); return [n.col, n.row, n.kind, n.label, typeof n.num === 'number' ? +n.num.toFixed(1) : n.num, n.pill || '', !!n.fut, n.unit]; }),
        [[0, 0, 'harvest', 'RM2 10/29', 700, '', false, hA], [1, 0, 'trim', 'RM2 11/8', 132, '', false, hA], [2, 0, 'in', 'RM2 11/8-10', 85, '85 left', false, hA],
          [3, 0, 'lab', 'RM2 at lab', '≈11/18', '', true, hA], [4, 0, 'pack', 'Jars RM2 11/14', 8, '', false, hA]]);
      // its links add up to its nodes: bulk + into the distro = flower (47 + 85 = 132); a pickup before its Jars day leaves
      // the In node, never Jars packed after it; the 1.2 lb over is said, never drawn or absorbed
      assert.deepEqual(out(hA), [[tA, null, 'dot']]);
      assert.deepEqual(out(tA), [['fb:Buyer X', 47, 'lb'], [iA, 85, 'lb']]);
      assert.equal(out(tA).reduce((a, e) => a + e[1], 0), nA(tA).num);
      assert.deepEqual(out(iA), [[lA, null, 'hair'], ['fx:distru', 9.5, 'lb'], ['fx:distro', 85, 'lb'], ['fx:labs', 0.4, 'lb'], ['n:2026-11-13', 5, 'lb'], ['n:2026-11-10', 12.1, 'lb']]);
      assert.deepEqual([out(lA), out(pA)], [[[pA, null, 'hair']], []]);
      assert.deepEqual([FA.rows[0].over, ids.includes('fx:unexplained'), FA.rows[0].hold, FA.rows[0].packDay], [1.2, false, iA, '2026-11-14']);
      // shared nodes: what the lots shown add up to; a lot with flower still at its grow holds it on its Trim node
      assert.deepEqual(['fb:Buyer X', 'fx:grow', 'fx:distru', 'fx:distro', 'fx:labs'].map(id => [nA(id).col, nA(id).group, +nA(id).num.toFixed(1)]),
        [[2, 'bulk', 47], [2, 'grow', 114.6], [5, 'distru', 9.5], [5, 'here', 174.1], [5, 'other', 0.4]]);
      assert.deepEqual([nA('t:23RD|3|2026-10-18|metrc').pill, FA.rows[2].hold, out('t:23RD|3|2026-10-18|metrc')], ['115 left', 't:23RD|3|2026-10-18|metrc', [['fx:grow', 114.6, 'lb']]]);
      // pickups: done ones by lot, newest on top; the sheet's planned ones glow, with the lab check in amber words
      assert.deepEqual(FA.nodes.filter(n => n.kind === 'nabis').map(n => [n.id, typeof n.num === 'number' ? +n.num.toFixed(1) : n.num, !!n.fut, n.warn || '']), [
        ['n:plan|2026-12-10', 'plan', true, 'COA tight'], ['n:plan|2026-12-04', 'plan', true, ''], ['n:plan|2026-11-20', 'plan', true, 'COA not back'], ['n:plan|2026-11-16', 'on sheet', false, ''],
        ['n:2026-11-13', 5, false, ''], ['n:2026-11-10', 14.1, false, ''], ['n:2026-10-27', 9.6, false, '']]);
      // a pre-roll run: its own lab result as a tag only when it needs a look (a fail), hairlines from each lot the lineage
      // names, never pounds
      const run = nA('p:pr|2026-10-14');
      assert.deepEqual([run.col, run.group, run.label, run.warn, run.pill, run.units, nA('p:pr|2026-11-20').num, nA('p:pr|2026-11-20').fut], [4, 'pre', 'Pre-rolls 10/14-15', '1 fail', '', [hG, hB, hC], 'plan', true]);
      assert.ok(FA.links.filter(e => e.b === 'p:pr|2026-10-14').length === 3 && FA.links.filter(e => e.b.startsWith('p:pr|')).every(e => e.lb === null && e.kind === 'hair'), 'a run is joined to its lots, with no pounds');
      // Worth a look: 5 lb or more still ours, trimmed over 30 days ago, oldest first
      assert.deepEqual(FA.look.map(x => [x.key, x.age]), [[hB, 72], [hG, 43], [hD, 38], [hC, 35]]);
      // the trace: a lot's node lights its own chain both ways, never another lot's nodes; its In does not light the bulk
      // buyer (those pounds never came in); a shared node lights every lot that reached it and nothing after it
      const tr = id => BT2.flowTrace(FA, id), unitOk = t => t.lit.every(id => { const n = nA(id); return !n.unit || n.unit === hA; });
      assert.deepEqual(tr(tA).lit.slice().sort(), [hA, tA, iA, lA, pA, 'fb:Buyer X', 'fx:distru', 'fx:distro', 'fx:labs', 'n:2026-11-13', 'n:2026-11-10'].sort());
      assert.ok(unitOk(tr(tA)) && unitOk(tr(iA)) && unitOk(tr(hA)) && !tr(iA).lit.includes('fb:Buyer X') && tr(iA).lit.includes(tA) && tr(iA).lit.includes(hA), "a lot's trace stays on its lot");
      assert.deepEqual([tr(iA).part['n:2026-11-10'], tr('n:2026-11-10').part['n:2026-11-10'], tr(iA).part['fx:distro'], +tr('fx:distro').part['fx:distro'].toFixed(1)], [12.1, 14.1, 85, 174.1]);
      assert.deepEqual([tr('fx:distro').down.length, tr('fb:Buyer X').lit, tr('n:2026-11-10').lit.includes(iA), tr('n:2026-11-10').lit.includes(`i:${hE}|2026-10-15`), tr('nope')], [0, ['fb:Buyer X', tA, hA], true, true, { lit: [], up: [], down: [], part: {} }]);
      assert.ok(tr('p:pr|2026-10-14').lit.includes(`h:25TH|1|2026-08-24`) && tr('p:pr|2026-10-14').down.length === 0 && !tr(pA).lit.includes('fx:distro'), 'a run lights the lots it was rolled from; Jars light their pickups, not the stock');
      // signed out (no Metrc lots): harvests, trims, sends and Jars from the sheets; no In, bulk, pickups or stock
      const M0f = BT2.build(baseH), F0 = BT2.flowView(M0f, BT2.hub(M0f, { today: T }), { today: T, scope: 'all' });
      assert.ok(F0.nodes.length > 0 && F0.tot.fl === 0 && !F0.nodes.some(n => ['in', 'bulk', 'here', 'distru', 'other', 'nabis'].includes(n.kind)), 'signed out: no moves, bulk, pickups or stock');
      // the page: Batch V2's code from Find on reads and polls nothing new
      const fsrc = html.slice(html.indexOf('/* Flow (beta, view only'), html.indexOf('/* ---- Batch V2 end ---- */'));
      assert.ok(fsrc.length > 2000 && !/sb\.from\(|\.rpc\(|setInterval\(/.test(fsrc), 'Flow reads and polls nothing new');
      assert.ok(/B2\.fwant = p\.get\('sel'\) \|\| '';/.test(html) && !/B2\.mode = 'flow'/.test(html) && html.includes('${weekHashTail()}${b2fTail()}') && /location\.hash\.replace\(\/&\(mode=flow\|mode=tl\|mode=st\|show=all\|sel=\[\^&\]\*\)\/g, ''\) \+ b2fTail\(\)/.test(fnH('b2fHash')) && !/B2\.mode = 'tl'|B2\.mode === 'tl'|&mode=tl\$/.test(html) && /if \(p\.get\('show'\) === 'all'\) B2\.fscope = 'all';/.test(html),
        'All 2026 and the item traced live in the address; the Canvas is the one view (old &mode=tl, &mode=st and &mode=flow links open it: nothing sets another mode any more); a click changes only that part of it');
      // Find also takes a strain (Gianni, 2026-11-17: "Add the strain search to Find a lot"): each strain with the lots shown
      // that hold it, newest first, and how many older lots do; the page names them in a strip and dims the other lots
      {
        const tideA = FA.strains.find(x => x.key === 'TIDE'), tideR = FR.strains.find(x => x.key === 'TIDE');
        assert.deepEqual(FA.strains.map(x => x.key), ['ANTIDOTE', 'BLACK LIGHT', 'RIPTIDE', 'TEA PARTY', 'TIDE', 'TIDEBANGER', 'VOODOO', 'ZANGBANGER'], 'the strains of the lots, by name');
        assert.deepEqual([tideA.lots.map(x => x.unit), tideA.more], [['t:15TH|B|2026-10-20', 'h:25TH|1|2026-04-20'], 0], 'All 2026: both Tide lots, newest first');
        assert.deepEqual([tideR.lots.map(x => x.unit), tideR.more], [['t:15TH|B|2026-10-20'], 1], 'Last 90 days: the lot shown, and one older said');
        assert.ok(FA.strains.every(x => x.lots.every(l => FA.rows.some(I => I.hold === l.id && I.key === l.unit))), "a strain's lot is a row of the board, by the node Find goes to");
        const fF = fnH('b2fFind'), fS = fnH('b2fStrainSync'), fA = fnH('b2fAct');
        assert.ok(/F\.strains\.flatMap\(x => \[x\.key, \.\.\.x\.also\]\.map\(k => \[sLabel\(k\), x\.key\]\)\)/.test(fF) && /const names = \[\.\.\.list, \.\.\.sts\]\.map/.test(fF) && /EDIT\.pickFrom\(names, t\)/.test(fF) && /b2f: 'strain'/.test(fF),
          'a strain typed resolves from the list, after the lots, by any way it was written');
        // one name per strain however it was written (Gianni, 2026-11-17: "Merge the messy strain names"): spaces, a cut's
        // number without its #, a cross written short, PHENOS on a known name; a name that only looks like one stays
        const mg = BT2.strainMerge(new Map([['FLASHBANG', 4], ['FLASH BANG', 1], ['FLASHBANG 19', 2], ['KING TIDE', 5], ['KINGTIDE', 5], ['KINGTIDE 23', 1], ['KING TIDE 23', 1], ['BLACK LIGHT', 19],
          ['BLACK LIGHT 27', 3], ['BLACK LIGHT #27', 6], ['STUDIO 54', 1], ['MAGIC MIRROR 4', 4], ['MAGIC MIRROR 7', 1], ['ZANGBANGER', 29], ['ZANG BANGERS', 2], ['ZB X BM #10', 1], ['ZB X BLACK MAGIC #10', 1],
          ['DM X ZB', 1], ['DARK MATTER X ZB', 2], ['PHENOS DM X ZB', 1], ['SMOOTHIE', 16], ['SMOOTHIE ZANGRIA #5', 1], ['SM X ZAN #5', 1], ['SMOOTHIE X ZANG #5', 1], ['SMOOTHIE 6 X ZB', 1], ['TEA TIME # #13', 1], ['TEATIME', 3],
          ['ZOAP', 1], ['ZOAP PHENOS', 1], ['20X PHENOS', 1], ['M8', 12], ['W X BM', 1], ['TIDEBANGER X BLUEBANGER', 1], ['BLUEBANGER X TIDEBANGER', 1], ['DARK MATTER X 2424', 1]]));
        assert.deepEqual(Object.fromEntries(mg), { FLASHBANG: 'FLASHBANG', 'FLASH BANG': 'FLASHBANG', 'FLASHBANG 19': 'FLASHBANG #19', 'KING TIDE': 'KING TIDE', KINGTIDE: 'KING TIDE', 'KINGTIDE 23': 'KING TIDE #23', 'KING TIDE 23': 'KING TIDE #23',
          'BLACK LIGHT': 'BLACK LIGHT', 'BLACK LIGHT 27': 'BLACK LIGHT #27', 'BLACK LIGHT #27': 'BLACK LIGHT #27', 'STUDIO 54': 'STUDIO 54', 'MAGIC MIRROR 4': 'MAGIC MIRROR 4', 'MAGIC MIRROR 7': 'MAGIC MIRROR 7', ZANGBANGER: 'ZANGBANGER',
          'ZANG BANGERS': 'ZANGBANGER', 'ZB X BM #10': 'ZANGBANGER X BLACK MAGIC #10', 'ZB X BLACK MAGIC #10': 'ZANGBANGER X BLACK MAGIC #10', 'DM X ZB': 'DARK MATTER X ZANGBANGER', 'DARK MATTER X ZB': 'DARK MATTER X ZANGBANGER',
          'PHENOS DM X ZB': 'DARK MATTER X ZANGBANGER', SMOOTHIE: 'SMOOTHIE', 'SMOOTHIE ZANGRIA #5': 'SMOOTHIE X ZANGRIA #5', 'SM X ZAN #5': 'SMOOTHIE X ZANGRIA #5', 'SMOOTHIE X ZANG #5': 'SMOOTHIE X ZANGRIA #5',
          'SMOOTHIE 6 X ZB': 'SMOOTHIE #6 X ZANGBANGER', 'TEA TIME # #13': 'TEATIME #13', TEATIME: 'TEATIME', ZOAP: 'ZOAP', 'ZOAP PHENOS': 'ZOAP', '20X PHENOS': '20X PHENOS', M8: 'M8', 'W X BM': 'W X BLACK MAGIC',
          'TIDEBANGER X BLUEBANGER': 'TIDEBANGER X BLUEBANGER', 'BLUEBANGER X TIDEBANGER': 'BLUEBANGER X TIDEBANGER', 'DARK MATTER X 2424': 'DARK MATTER X 2424' }, 'the names kept');
        assert.ok(FA.strains.every(x => Array.isArray(x.also)) && /also written/.test(fS) && !/strainMerge/.test(html.slice(html.indexOf('const PIPE = (() => {'), html.indexOf('/* ===== BATCH V2 MODEL START'))),
          "a strain carries the other ways it was written, the strip says them, and only Batch V2's Flow merges names");
        assert.ok(/a === 'strain'/.test(fA) && /b2fStrainSync\(\)/.test(fA) && !/render\(\)/.test(fA.slice(fA.indexOf("a === 'strain'"), fA.indexOf("a === 'n'"))), 'picking a strain rebuilds nothing');
      }
      // the dark look (Gianni, 2026-11-17: "Add a dark look"): only in Flow, on the app's dark base; dark unless this
      // browser chose Light; kept in the browser, never in the address; the Timeline and the other pages keep theirs
      assert.ok(/const b2fDark = \(\) => S\.view === 'batches2' && b2fLook\(\) === 'dark';/.test(html) && /loadPref\(B2F_LOOK, 'dark'\) === 'light' \? 'light' : 'dark'/.test(html), 'dark only on Batch V2 (the one view), and by default');
      // the Stages model and the Canvas (the one view since 2026-11-18; the Timeline and its trace were removed that day)
      {
        const rb = fnH('renderBatches2');
        // Stages (Gianni, 2026-11-17: a picture of a production-chain tool, "a bit more like this", then "Yes, build it"): every
        // lot by step, a row per packaged product (strain and unit type), lines out of each product to where it went
        {
          const K = 'h:23RD|2|2026-10-29', G = 'p:h:23RD|2|2026-10-29|2026-11-14', J = `s:p|${K}|${G}|TIDEBANGER|jar`, Po = `s:p|${K}|${G}|TIDEBANGER|pouch`;
          const outs = new Map([['FA', { jar: { nabis: [['2026-10-27', 10], ['2026-11-13', 300]], distru: 200, left: 400 }, pouch: { nabis: [['2026-11-13', 50]], distru: 0, left: 50 } }]]);
          const V0 = BT2.stageView(FA, HBb, { today: T }), V = BT2.stageView(FA, HBb, { today: T, outs });
          assert.deepEqual(V.lots.map(L => L.key), ['h:23RD|2|2026-10-29', 't:15TH|B|2026-10-20', 'h:23RD|3|2026-10-07', 'h:25TH|2|2026-10-05', 'h:15TH|A|2026-10-02', 'h:OLYMPIC|2|2026-09-28', 'h:23RD|1|2026-09-22', 'h:25TH|1|2026-08-24', 'h:25TH|1|2026-04-20'], 'a block per lot, newest first');
          const L = V.lots[0];
          assert.deepEqual([L.h.id, L.h.lb, L.t.id, L.lab.state, L.lab.wait, L.groups.map(g => [g.id, g.pre, g.fut, g.items.map(i => [i.id, i.t, i.n])])],
            [`s:h|${K}`, 700, `s:t|${K}`, 'due', true, [[G, false, false, [[J, 'jar', 1000], [Po, 'pouch', 100]]]]], 'its harvest, trim and test, then a row for each strain and unit type (pouches ride their jars\' row)');
          const outOf = (W, id) => W.links.filter(l => l.a === id).map(l => [l.b, l.n, l.u]);
          assert.deepEqual([outOf(V, `s:h|${K}`), outOf(V, `s:l|${K}`)], [[[`s:t|${K}`, 0, '']], [[J, 0, ''], [Po, 0, '']]], 'harvest to trim, and the test to its jars');
          assert.deepEqual([outOf(V, J), outOf(V, Po)], [[['n:2026-10-27', 10, 'u'], ['n:2026-11-13', 300, 'u'], ['s:dz', 200, 'u'], ['s:hereP', 400, 'u']], [['n:2026-11-13', 50, 'u'], ['s:hereP', 50, 'u']]], 'lines out of each product: its pickups by day, Distru, what is still here');
          assert.deepEqual([outOf(V0, J), V0.end.dz, V0.end.hereP, V0.picks.map(x => x.id)], [[], 0, 0, ['n:plan|2026-12-10', 'n:plan|2026-12-04', 'n:plan|2026-11-20', 'n:plan|2026-11-16']], "without the job's products: the rows, no lines out, only the pickups still planned");
          assert.deepEqual([V.picks.map(x => x.id), V.end.dz, V.end.hereP, V.buyers], [['n:plan|2026-12-10', 'n:plan|2026-12-04', 'n:plan|2026-11-20', 'n:plan|2026-11-16', 'n:2026-11-13', 'n:2026-10-27'], 200, 450, [['Buyer X', 47]]], 'the last column: the pickups something rode on and the planned ones (as far ahead as the sheet goes), Distru, still here, bulk buyers');
          // an estimated harvest (Gianni, 2026-11-24, "Yes, draw them"): a planned trim with no harvest gets one, its grow's
          // usual drying before it (the middle of its last 5 lots' harvest to trim, else 9 days); a trim no longer planned doesn't
          { const Fs = { rows: [{ key: 'u1', site: 'OLYMPIC', room: '3', src: 's', unit: { id: 'u1', site: 'OLYMPIC', h: null, t: { id: 't:x', start: '2026-12-10', end: '2026-12-12' } }, rows: [] }],
              nodes: [{ id: 't:x', kind: 'trim', unit: 'u1', fut: true, num: 111.9, approx: true }], links: [], dry: { OLYMPIC: { days: 10, n: 4 } }, strains: [] }, HB0 = { picks: [], units: [] };
            const Ls = BT2.stageView(Fs, HB0, { today: '2026-11-24' }).lots[0], Ln = BT2.stageView(Object.assign({}, Fs, { dry: {} }), HB0, { today: '2026-11-24' }).lots[0];
            const Ld = BT2.stageView(Object.assign({}, Fs, { nodes: [Object.assign({}, Fs.nodes[0], { fut: false })] }), HB0, { today: '2026-11-24' }).lots[0];
            const Cs = BT2.canvasLay({ lots: [Ls], picks: [] }, { w: new Map([[Ls.h.id, 100], [Ls.t.id, 90]]) });
            assert.deepEqual([Ls.h.est, Ls.h.none, Ls.h.d, Ls.h.estDays, Ls.h.estN, Ln.h.d, Ln.h.estDays, Ld.h.est, Ld.h.d, !!Cs.pos.get(Ls.h.id) && Cs.pos.get(Ls.h.id).x < Cs.pos.get(Ls.t.id).x],
              [true, true, '2026-11-30', 10, 4, '2026-12-01', 9, false, '', true], "a planned trim with no harvest gets an estimated one, its grow's usual drying before it (else 9 days), drawn on that day; a trim not planned gets none");
            const Ln0 = BT2.stageView(Fs, HB0, { today: '2026-11-24', est: false }).lots[0], Lb = BT2.stageView(Object.assign({}, Fs, { noEst: new Set(['u1']) }), HB0, { today: '2026-11-24' }).lots[0];
            assert.deepEqual([Ln0.h.est, Ln0.h.d, Lb.h.est], [false, '', false], "no estimate before Metrc's harvests are read, nor where a harvest of the grow may already be the trim's");
            // (review fixes, 2026-11-24: a Metrc "first packaged" day is no trim; a harvest of the grow that dried to no trim, or
            // to a later one, may be this trim's: Metrc put Olympic's Oct 10 harvest in room 1, its trim was room 2's)
            const U = (id, site, h, t) => ({ id, site, h: h ? { date: h } : null, t: t ? Object.assign({ start: t[0], done: !!t[1] }, t[2] ? { metrc: true } : {}) : null });
            const HE = BT2.harvestEst([U('a', '23RD', '2026-10-01', ['2026-10-11', 1]), U('b', '23RD', '2026-09-01', ['2026-09-11', 1]), U('c', '23RD', '2026-08-01', ['2026-08-14', 1, 1]),
              U('d', '25TH', '2026-07-01', ['2026-07-14', 1, 1]), U('e', '25TH', '2026-06-01', ['2026-06-12', 1, 1]),
              U('p1', 'OLYMPIC', null, ['2026-10-20', 0]), U('h1', 'OLYMPIC', '2026-10-10', null), U('p2', '23RD', null, ['2026-12-18', 0]), U('h2', '23RD', '2026-11-21', ['2026-12-01', 0])]);
            assert.deepEqual([HE.dry, [...HE.noEst]], [{ '23RD': { days: 10, n: 2 } }, ['p1']],
              "each grow's usual drying from its lots with a trim sheet tab (never Metrc's first packaged day); a planned trim another room's lone harvest may be gets no estimate, one after a harvest that has its own trim does");
            const fW = fnH('b2cWords'), fB = fnH('b2cBody');
            assert.ok(/n\.est \? \[`\$\{b2sLot\(L\)\} · ≈ harvest`, ''\]/.test(fW) && /fut: L\.h\.fut \|\| L\.h\.est, tip: L\.h\.est \? b2sEstWhy\(L\)/.test(fB) && /'Expected harvest'/.test(fnH('b2sCardHTML')) && /Metrc doesn't show this harvest yet/.test(fnH('b2sLotHTML')),
              "an estimated harvest reads '≈ harvest', looks planned, and its tip and card say why and that Metrc will have the real day"); }
          // a trim's two numbers (Gianni, 2026-11-18: "on each trim I want the number of lbs trim (to the second decimal) and under it the what remains in METRC from that trim")
          assert.deepEqual([[L.t.lb, L.t.sheet, L.t.left], (x => [+x.sheet.toFixed(2), x.left])(V.lots[1].t)], [[132, null, 85], [55.12, null]], "a trim carries the trim sheet's pounds when a tab has it, and the flower Metrc still shows from it (no Metrc lot read: none)");
          // the move into the 25th distro (Gianni, 2026-11-18: "doesn't this get transferred to 25th first before being packaged?")
          assert.deepEqual([L.inn.id, L.inn.d, L.inn.d1, L.inn.lb, L.inn.gid, L.inn.wait], [`s:i|${K}`, '2026-11-08', '2026-11-10', 85, `i:${K}|2026-11-08`, false], 'a lot has one move into the 25th distro: its first day to its last, the pounds moved, the Timeline\'s own card');
          assert.deepEqual([outOf(V, `s:t|${K}`), outOf(V, `s:i|${K}`)], [[['s:fb|Buyer X', 47, 'lb'], [`s:i|${K}`, 85, 'lb']], [['s:hereF', 85, 'lb'], [`s:l|${K}`, 0, '']]], 'bulk leaves from the trim; the rest moves into the distro, where the loose flower sits and the test follows');
          { const W2 = BT2.stageView(FA, HBb, { today: T, outs, waitIn: g => g.day === '2026-11-08', waitPick: g => g.id === 'n:2026-11-13' });
            assert.deepEqual([W2.lots[0].inn.wait, W2.nodes.filter(n => n.wait && n.kind !== 'l').map(n => n.id)], [true, [`s:i|${K}`, 'n:2026-11-13']], "a move in or a pickup Metrc hasn't marked received is flagged"); }
          // a planned pickup on the Canvas carries its drops, strains and lab risk; one on the sheet but not in Metrc yet
          // (today or before) has no risk of its own (Gianni, 2026-11-23: "Tidy Canvas first")
          { const pn = id => V.nodes.find(n => n.id === id);
            assert.deepEqual([['n:plan|2026-11-20', 'n:plan|2026-11-16'].map(id => [pn(id).plan, pn(id).coa, pn(id).drops, pn(id).strains])],
              [[[true, 'late', ['Dec drop 1', 'Dec drop 1b'], ['SMOOTHIE', 'TIDE']], [false, null, ['Nov drop 4'], []]]], 'a planned pickup row knows its drops, the strains they name and its lab risk');
            assert.deepEqual([pn('n:plan|2026-11-20').chk, pn('n:plan|2026-12-04').chk, pn('n:plan|2026-11-16').chk], ['late', 'ok', null], 'and its whole lab check (none for one dated today or before)'); }
          // flower still ours by lab stage: each lot's left_by_lab shared over the pounds it adds (none read: unknown)
          { const sum = o => Object.values(o).reduce((a, v) => a + v, 0);
            assert.deepEqual([+sum(V.end.lab).toFixed(2), +V.end.lab.unknown.toFixed(2)], [+V.end.hereF.toFixed(2), +V.end.hereF.toFixed(2)], 'no lab split read: all of it unknown');
            const FL = Object.assign({}, FA, { rows: FA.rows.map(I => Object.assign({}, I, { rows: (I.rows || []).map(r => Object.assign({}, r, { left_by_lab: { passed: 60, testing: 20, untested: 0, failed: 0 } })) })) });
            const V3 = BT2.stageView(FL, HBb, { today: T, outs }), lab = V3.end.lab;
            assert.deepEqual([+sum(lab).toFixed(2), +(lab.passed / lab.testing).toFixed(2), lab.untested, lab.failed], [+V3.end.hereF.toFixed(2), 3, 0, 0], 'the split adds up to Flower still ours, in each lot\'s own proportions'); }
          // the words (Gianni, 2026-11-23: "Tidy Canvas first"): no standing hint sentence; "Flower still ours" with its lab
          // split under it; a planned pickup says its strains (else its drop), its lab risk in amber words
          { const hl = new Function('lb0', fnH('b2HereLab') + 'return b2HereLab;')(n => String(Math.round(n)));
            assert.equal(hl({ lab: { passed: 129.4, testing: 148, untested: 125, failed: 0, unknown: 0.2 } }).replace(/\u00a0/g, ' '), '130 passed · 148 in testing · 125 untested', 'whole pounds that add up to the total (403)');
            assert.ok(/^\d+\u00a0passed · \d+\u00a0in\u00a0testing$/.test(hl({ lab: { passed: 3, testing: 4 } })), 'a number and its words never part at a line end');
            const pr = new Function('COA_WORD', html.match(/const b2PickRisk = [^\n]*\n/)[0] + 'return b2PickRisk;')({ failed: 'Failed test', late: 'COA not back', tight: 'COA tight' });
            assert.deepEqual([pr({ plan: true, coa: 'late' }), pr({ plan: false, coa: 'late' }), pr({ plan: true, coa: 'ok' }), pr({ kind: 't' })], ['COA not back', '', '', ''], 'amber words only on a planned pickup at risk, in the words the rest of the page uses');
            const pp = new Function('dropLabel', html.match(/const b2PickPlan = [\s\S]*?\};\n/)[0] + 'return b2PickPlan;')(d => d.toLowerCase());
            assert.deepEqual([pp({ strains: ['A', 'B', 'C'] }), pp({ strains: ['A'] }), pp({ strains: [], drops: ['DEC DROP 3', 'DEC DROP 4'] }), pp({})], ['3 strains', '1 strain', 'dec drop 3 +1', 'planned']);
            assert.ok(!/Grows on top: harvest, trim and each bulk sale/.test(html) && /\['Flower still ours'/.test(html) && !/'Loose flower'/.test(html), 'the hint sentence is gone; Loose flower reads Flower still ours');
            assert.ok(/by\('hereF'\)\.map\(n => btn\(n, \{ sub: b2HereLab\(V\.end\) \}\)\)/.test(html) && /b2PickRisk\(n\) \? ' warn' : ''/.test(html) && /\.b2s-n\.warn span\{color:#8A4B00\}/.test(html), 'the lab split under Flower still ours; a planned pickup\'s lab risk in amber'); }
          const tr = BT2.stageTrace(V, J), tp = BT2.stageTrace(V, 'n:2026-11-13');
          assert.deepEqual([[...tr.up].sort(), [...tr.dn].sort()], [[`s:h|${K}`, `s:i|${K}`, `s:l|${K}`, `s:t|${K}`].sort(), ['n:2026-10-27', 'n:2026-11-13', 's:dz', 's:hereP'].sort()], 'a product lit: all it came from (the move into the distro too), all it went to');
          assert.deepEqual([[...tp.up].sort(), tp.dn.size], [[J, Po, `s:h|${K}`, `s:i|${K}`, `s:l|${K}`, `s:t|${K}`].sort(), 0], 'a pickup lit: every product on it, back to the harvest');
          const fR = fnH('b2sRender'), fDr = fnH('b2sDraw'), fC = fnH('b2sCardHTML'), fFt = fnH('b2sFit');
          assert.ok(html.includes('<div class="b2s" id="b2-stage"></div>') && /BT2\.stageView\(F, HB, \{ outs, today, waitIn, waitPick, est: !!B2\.hv \}\)/.test(fR) && /r\.went\.products/.test(fR) && /BT2\.stageTrace\(V, id\)/.test(fDr) && /b2cBody\(V, outs, keep, jump\);\n\}/.test(fR), 'the page draws the model, through the Canvas');
          assert.ok(/b2cFit\(\)/.test(fFt) && !/B2S_HEAD|B2S_RH|b2s-heads|b2s-out|B2\.sstick|B2\.spos/.test(html), "the step columns' own code is gone with the Stages button");
          assert.ok(/data-b2s="\$\{esc\(n\.id\)\}"/.test(fnH('b2cBody')) && /b2sSelect\(n\.dataset\.b2s === B2\.ssel \? '' : n\.dataset\.b2s/.test(fnH('b2sInit')) && /Date\.now\(\) - \(B2\.dragged \|\| 0\) < 80/.test(fnH('b2sInit')), 'a click traces, the same click clears, the end of a drag is neither');
          assert.ok(/class="b2-lnk" data-b2="/.test(fC) && /body = b2sLotHTML\(n, L, prods, name, lnk\);/.test(fC) && /Metrc's packages account for/.test(fC), "the card: figures, came from, went to, and the Timeline's own cards one press away");
          // a lot's card (Gianni, 2026-11-24: "this looks really messy on the right, can you do a better job of summarizing
          // over there?"): its steps (each opens its own card), one bar of where the flower went whose rows add up, products
          // in a line, the rest folded under Details
          { const fL = fnH('b2sLotHTML');
            assert.ok(/class="b2s-st\$\{n\.kind === kind \? ' on' : ''\}/.test(fL) && /data-b2="\$\{esc\(id\)\}"/.test(fL) && /class="b2s-wbar"/.test(fL) && (html.match(/^\s*\.b2s-bar\{/gm) || []).length === 1 && /more went out than Metrc shows packaged/.test(fL) && /'Not harvested yet\.'/.test(fL) && /By lab: /.test(fL) && /\['left', 'Still ours', left/.test(fL) && /Math\.abs\(shown - tot\) >= 0\.5/.test(fL) &&
              /<details class="b2s-det"><summary>Details<\/summary>/.test(fL) && /Planned \$\{esc\(w\)\}/.test(fL) && !/b2FlowHTML/.test(fL) && !/<select|\$\s*\d|dollar|price/i.test(fL),
              "a lot's card: its steps (the clicked one lit, each opening its card), where the flower went in rows that add up, products in a line, Details folded; no money"); }
          // Canvas (Gianni, 2026-11-18, of the Stages view: "I wanted view like this but combined with the timeline view in a sort
          // of free floating space where the user can scroll in any direction", then "Yes, build it"): the Stages rows, each on its day
          {
            const w = new Map(V.nodes.map(n => [n.id, n.kind === 'l' ? [50, 110] : 120])), C = BT2.canvasLay(V, { w, today: T, top: 46 }), X = d => BT2.gap(C.d0, d) * 30, at = id => C.pos.get(id);
            assert.deepEqual([C.d0, C.px, C.W === C.days * 30, C.sites.map(s => s.site)], ['2026-04-13', 30, true, ['HUB', 'GROW']], 'the 25th distro opens above Grows on the same 30px calendar');
            const [hub, grows] = C.sites;
            assert.equal(hub.top, 46, 'the distro starts immediately below the calendar');
            assert.equal(hub.top + hub.h, grows.top, 'the blue distro region ends at the grow section');
            for (const pos of C.pos.values()) {
              const region = pos.band === 'HUB' ? hub : grows;
              assert.ok(pos.y >= region.top && pos.y + (pos.h || 28) <= region.top + region.h, 'the entire node stays in its section');
            }
            for (const [site, lot] of [['HUB', { groups: [], inn: { id: 'in', d: T } }], ['GROW', { groups: [], t: { id: 'trim', d: T } }]]) {
              const only = BT2.canvasLay({ lots: [lot] }, { top: 46 });
              assert.deepEqual(only.sites.map(s => [s.site, s.top]), [[site, 46]], 'no empty band above a lone section');
            }
            const gh = at(`s:h|${K}`), gt = at(`s:t|${K}`), inn = at(`s:i|${K}`);
            assert.deepEqual([gh.x, gt.x, gh.y === gt.y, gh.band, gt.band], [X('2026-10-29'), X('2026-11-08'), true, 'GROW', 'GROW'], "a lot's harvest and trim sit on their days, on one row of the Grows section");
            assert.deepEqual([inn.x, inn.band, inn.y < gt.y, inn.y >= hub.top], [X('2026-11-08'), 'HUB', true, true], 'the transfer goes up from trim into distro on its actual day');
            assert.deepEqual([BT2.canvasLab({ sent: '2026-11-12', at: '2026-11-18' }), BT2.canvasLab({ sent: '2026-11-12' }), BT2.canvasLab({ back: '2026-11-18' })], [['2026-11-12', '2026-11-18'], ['2026-11-12'], ['2026-11-18']], 'a test is two rows (sent, result) when both days are known');
            const lab = at(`s:l|${K}`);
            assert.deepEqual([lab.d, lab.x, lab.d2, lab.x2, lab.y > inn.y, lab.band], ['2026-11-12', X('2026-11-12'), '2026-11-18', X('2026-11-18'), true, 'HUB'], 'the Test row sits on its real day: where the move in is in the way it drops to the line under it, never to a later day; the COA row sits on the expected day');
            assert.deepEqual([at(J).d, at(J).x, at(Po).x, at(Po).y - at(J).y, at(J).w], ['2026-11-14', X('2026-11-14'), at(J).x, 31, 232], 'the products stack on their packing day (under the rows in the way), never on a later one');
            assert.ok(at(J).y - 22 >= lab.y + 30, "a stack's heading clears the test's line above it");
            assert.deepEqual(C.heads, [{ id: G, lot: K, x: at(J).x, y: at(J).y - 17 }], 'a heading over each stack');
            assert.deepEqual([C.picks.map(p => [p.id, p.x, p.row]), C.pickRows], [[['n:2026-10-27', X('2026-10-27'), 0], ['n:2026-11-13', X('2026-11-13'), 0], ['n:plan|2026-11-16', X('2026-11-16'), 1], ['n:plan|2026-11-20', X('2026-11-20'), 0], ['n:plan|2026-12-04', X('2026-12-04'), 0], ['n:plan|2026-12-10', X('2026-12-10'), 0]], 2], 'each pickup on its day; one the pickup before is still in the way of goes on a second line, never to a later day');
            assert.ok(/e\.style\.top = \(7 \+ p\.row \* 32\) \+ 'px'/.test(fnH('b2cBody')) && /foot\.style\.height/.test(fnH('b2cBody')), "the pickups' row grows a line when two pickups are close");
            { const C2 = BT2.canvasLay(V, { w, h: new Map([[`s:t|${K}`, 44]]), today: T, top: 46 }); assert.deepEqual([C2.pos.get(`s:t|${K}`).h, C2.pos.get(`s:h|${K}`).h, C2.pos.get(`s:t|${K}`).x], [44, 28, gt.x], 'a trim with its second line is a taller row; the layout is told its height'); }
            assert.ok(/const b2cLb2 = v => Number\(v\)\.toLocaleString\('en-US', \{ minimumFractionDigits: 2, maximumFractionDigits: 2 \}\);/.test(html) && /n\.sheet != null \? n\.sheet : n\.lb/.test(fnH('b2cWords')) && /\$\{b2cLb2\(L\.t\.left\)\} left in Metrc/.test(fnH('b2cBody')) && /L\.t\.left != null && !L\.t\.fut/.test(fnH('b2cBody')) && /\.b2s-n\.two\{height:44px;/.test(hcss), "a trim row: its pounds to two decimals (the trim sheet's first), and under them what Metrc still shows; a planned trim has no second line");
            const lotY = k => C.lots.find(l => l.key === k && l.band === 'GROW').y;
            assert.ok(lotY('h:23RD|1|2026-09-22') === lotY(K) && lotY('h:OLYMPIC|2|2026-09-28') > lotY(K) && C.lots.every(a => C.lots.every(b => a === b || a.band !== b.band || a.y !== b.y || a.x1 + 34 <= b.x0 || b.x1 + 34 <= a.x0)), 'every facility shares the Grows section (Olympic too); a row sits as high as it fits and two on one line never touch');
            assert.ok(C.lots.filter(l => l.key === K).map(l => l.band).join() === 'GROW,HUB' && !C.lots.some(l => l.key === 'h:15TH|A|2026-10-02' && l.band === 'HUB'), 'a lot is a row in each section; one that never moved in has none in the distro');
            assert.ok(!at('s:h|t:15TH|B|2026-10-20') && at('s:t|t:15TH|B|2026-10-20').x === X('2026-10-20'), 'a lot with no harvest read starts at its trim');
            assert.equal(BT2.canvasLay({ lots: [], picks: [] }, {}).pos.size, 0, 'nothing to show: an empty canvas');
            const fB = fnH('b2cBody'), fL = fnH('b2cLinks'), fG = fnH('b2cGuide');
            assert.ok(/const b2sOn = \(\) => B2\.mode === 'cv';/.test(html) && /b2cBody\(V, outs, keep, jump\);/.test(fR) && /BT2\.canvasLay\(V, \{ w, h: hs, today, top: B2C_HEAD \}\)/.test(fB), "the Canvas is drawn in the Stages box from the Stages model, laid out by canvasLay with the rows' measured widths");
            assert.ok(/class="b2c-foot"/.test(fB) && /class="b2c-end"/.test(fB) && /class="b2c-head"/.test(fB) && /\.b2c-head\{position:sticky;top:0;/.test(hcss) && /\.b2c-foot\{position:sticky;bottom:0;/.test(hcss), "the dates stay on top, the pickups' row at the bottom, what has no day in a docked column");
            assert.ok(/if \(cls === 'e'\) return;/.test(fL) && /if \(moved && !lv\) return;/.test(fL) && /b2cLinks\(true\); b2cMini\(\);/.test(fB), 'links into the docked column are drawn only when lit; on a scroll only the links into the rows that ride the window are drawn again');
            assert.ok(/el\.dataset\.part === '1' \? p\.d2 : p\.d/.test(fG) && / b2cGuide\(n\);/.test(fnH('b2sInit')), "hover marks an item's real day or days");
            assert.ok(/data-b2f="ctoday"/.test(fB) && /a === 'ctoday'/.test(fnH('b2fAct')) && !/<select/.test(fB), 'a Today button; no plain select');
            assert.ok(/\.b2c-wrap\{/.test(hcss) && !/b2f-dark \.b2c-/.test(hcss), "both looks share the Canvas's rules through the .b2s box's variables");
            assert.ok(/pa\.band === 'GROW' && pb\.band === 'HUB'/.test(fL) && /\.b2s-lk path\.mv\{stroke:var\(--s-mv\)/.test(hcss) && /class="b2c-reg hub"/.test(fB) && /every lot is tested, packed and shipped from here/.test(fB) && /Grows <small>harvest, trim and bulk sales<\/small>/.test(fB) && /btn\(L\.inn, \{ wait: L\.inn\.wait \}\)/.test(fB), 'two strips, Grows and the 25th distro; the move between them is its own line; an open move throbs');
            // bulk sales (Gianni, 2026-11-18: "I want bulk transfers to be their own bubbles in the cultivation section")
            {
              const bL = { key: 'k', site: '23RD', h: { id: 'h', d: '2026-10-01' }, t: { id: 't', d: '2026-10-10' }, inn: { id: 'i', d: '2026-10-12' }, lab: null, groups: [],
                bulk: [{ id: 'b1', d: '2026-10-11', from: 'grow' }, { id: 'b2', d: '2026-10-11', from: 'grow' }, { id: 'b3', d: '2026-10-13', from: 'distro' }] };
              const bY = BT2.canvasLay({ lots: [bL], picks: [] }, { w: new Map([['h', 100], ['t', 90], ['b1', 120], ['b2', 120], ['i', 110], ['b3', 120]]) }), q = id => bY.pos.get(id);
              const bX = d => BT2.gap(bY.d0, d) * bY.px;
              assert.ok(q('b1').band === 'GROW' && q('b2').band === 'GROW' && q('h').y === q('t').y && q('b1').x === bX('2026-10-11') && q('b2').x === bX('2026-10-11') && q('b1').y > q('t').y && q('b2').y > q('b1').y, "a grow's bulk sales never leave their day: where the trim is in the way they sit on the lines under it, one bubble each");
              assert.ok(q('b3').band === 'HUB' && q('b3').x === bX('2026-10-13') && q('b3').y > q('i').y, "a sale from the 25th distro sits on its day with the lot's distro rows");
              const bF = BT2.canvasLay({ lots: [Object.assign({}, bL, { inn: null, bulk: [{ id: 'b9', d: '2026-10-20', from: 'grow' }] })], picks: [] }, { w: new Map([['h', 100], ['t', 90], ['b9', 120]]) });
              assert.ok(bF.pos.get('b9').y === bF.pos.get('t').y && bF.pos.get('b9').x === BT2.gap(bF.d0, '2026-10-20') * bF.px, "a sale clear of the trim sits on the lot's own row, on its day");
              const fS = BT2.stageView.toString();
              assert.ok(/went\.bulk_by/.test(fS) && /sell\('grow', src\)/.test(fS) && /sell\('distro', L\.inn \? L\.inn\.id : growSrc\)/.test(fS) && /btn\(b\)/.test(fB) && /Bulk sold \$\{md\(n\.d\)\}/.test(fnH('b2cWords')), 'each sale from went.bulk_by is its own row, linked from the trim (or the move) and on to its buyer');
            }
          }
        }
      }
      assert.ok(/const fdark = b2fDark\(\);[^\n]*\n\s*document\.body\.classList\.toggle\('b2f-dark', fdark\);\n\s*document\.body\.toggleAttribute\('data-light', !STYLED_VIEWS\.includes\(S\.view\) && !fdark\);/.test(html), "render() gives Flow the app's dark base and every other page its own look");
      const dcss = hcss.split('\n').filter(l => /^\s*body\.b2f-dark/.test(l));
      // the one view (Gianni, 2026-11-18: the Stages and Timeline buttons dropped, "Yes, delete it" to their code): the Canvas
      // alone, Find in the top row, the bar under the title, every card docked on the right, every dark rule scoped
      assert.ok(dcss.length >= 15 && hcss.split('\n').filter(l => /b2f-dark/.test(l) && !/^\s*body\.b2f-dark[ {]/.test(l) && !/^\s*(\/\*|Supplies|Flow,)/.test(l)).length === 0, 'every dark rule is scoped to body.b2f-dark');
      assert.ok(/sec\.classList\.add\('b2s-on'\);/.test(fnH('b2ModeBar')) && !/id="b2-mode"|'Timeline'\]|'Stages'\]|a === 'mode'|B2\.mode = '(st|tl|flow)'/.test(html) && /B2\.mode = 'cv';/.test(html),
        'one view, the Canvas: no view buttons (the Stages and Timeline buttons were dropped 2026-11-18)');
      assert.ok(/<label class="b2f-findl" id="b2t-findl"><span>Find<\/span><input type="text" id="b2f-find" list="b2f-lots"/.test(html) && html.includes('<div class="b2t-bar" id="b2t-bar"></div>') && html.includes('<div class="b2s" id="b2-stage"></div>') &&
        !/id="b2-scroll"|id="b2t-rail"|id="b2-flow"|id="b2-date"|function (b2fRender|b2tModel|b2Shelf|b2Measure)\(/.test(html), 'Find in the top row, the bar under the title, the Canvas box; the Timeline and the step columns are gone');
      assert.ok(/#view-batches2 #b2-pop\{left:auto !important;top:0 !important;right:0;bottom:0;/.test(hcss) && /body\.b2f-open\[data-view="batches2"\] #app\{padding-right:356px\}/.test(hcss) && hcss.includes('body.b2f-dark #b2-pop{background:var(--panel);'),
        'every card docks on the right, the page makes room for it, and it goes dark with the view');
      assert.ok(/@keyframes b2-throb/.test(hcss) && hcss.includes('.b2s-n.wait{--k:#D4B63A;animation:b2-throb 2.2s ease-in-out infinite}'), "the throb: faint, in the step's own colour");
      assert.ok(/body\.b2f-dark \.b2s\{--s-bg:/.test(hcss) && /\.b2s-cv\.tr \.b2s-lk path\.up\{stroke:var\(--s-up\)/.test(hcss) && /\.b2s-on \.b2s\{display:block\}/.test(hcss), 'one set of rules for both looks; came from in gold, went to in blue');
      assert.ok(/data-b2f="go"/.test(fnH('b2fStrainSync')) && /data-b2f="strain" data-id=""/.test(fnH('b2fStrainSync')) && /data-b2f="scope" data-id="all"/.test(fnH('b2fStrainSync')) &&
        !/strain/.test(html.slice(html.indexOf('const b2fTail ='), html.indexOf('\n', html.indexOf('const b2fTail =')))), "a strain's strip: a button per lot, the older lots, Clear; the strain stays out of the address");
      assert.ok(/a === 'go'\) b2sGo\(id\);/.test(fnH('b2fAct')) && /b2Open\(a, b, e\.detail === 0\)/.test(fnH('b2Init')), "Find goes to the Canvas's lot; a card's links open the other cards");
      console.log(`batch V2 Flow: ${FA.nrows} lots by step (${FR.nrows} in the last ${BT2.FLOW_DAYS} days), ${FA.nodes.length} rows and ${FA.links.length} links; lot A reads ${out(tA).map(e => e[1]).join(' + ')} = ${nA(tA).num} lb; a click lights ${tr(tA).lit.length} of them`);
    }
    console.log(`batch V2 hub: grows ${HB.grow.map(G => G.site).join(', ')} then the 25th distro; ${HB.ins.length} In (moves within 3 days, 1 lb or more, Filifera only), ${HB.picks.filter(g => g.state === 'done').length} pickups and ${HB.picks.filter(g => g.state !== 'done').length} from the sheet, ${HB.units.filter(u => u.kind === 'run').length} pre-roll runs; the lists regroup nothing; words like "${BT2.inBubble(iA)}", "${BT2.pickBubble(HB.picks[1])}", "${BT2.runBubble(rp)}"`);
  }
}
// On hand page (beta; Gianni, 2026-11-18: "how much packaged product is on hand (for distu or Nabis) at any given time especially at
// future dates", "the amount per unit type and strain type", then of four mockups the weeks-across table: "I like this one the most")
{
  const ohSrc = html.split('/* ===== ON HAND MODEL START =====')[1].split('/* ===== ON HAND MODEL END ===== */')[0];
  const OH = new Function('PIPE', '/*' + ohSrc + '; return OH;')(PIPE);
  const rows = [
    { src: 'distru', strain: 'Smoothie', kind: 'jar', qty: 1000, testing: false },
    { src: 'distru', strain: 'Smoothie', kind: 'jar', qty: 500, testing: true, lab_state: 'PENDING' },
    { src: 'distru', strain: 'Smoothie', kind: 'jar', qty: 200, testing: true, lab_state: 'PASSED' },
    { src: 'nabis', strain: 'Smoothie', kind: 'jar', qty: 300, held: 100, incoming: 20, weeks_on_hand: 4 },
    { src: 'nabis', strain: 'Tide', kind: 'jar', qty: 50, held: 0, weeks_on_hand: 0 },
    { src: 'distru', strain: 'Tide', kind: 'bulk', qty: 999, unit: 'g' }, { src: 'nabis', strain: 'Tide', kind: 'vape', qty: 5 }];
  const M = OH.project({ rows, today: '2026-11-18', weeks: 2, picks: ['2026-11-24'], dz: { jar: 500 },
    adds: [{ day: '2026-11-23', key: 'TIDE', kind: '5pk', qty: 600 }, { day: '2026-11-18', key: 'TIDE', kind: 'jar', qty: 9 }] });
  const sj = M.get('SMOOTHIE', 'jar'), tj = M.get('TIDE', 'jar'), t5 = M.get('TIDE', '5pk');
  assert.deepEqual([M.n, M.kinds.map(k => k[0]), M.strains, M.rows.length], [15, ['jar', '5pk'], ['SMOOTHIE', 'TIDE'], 3], 'a row per strain and unit type that is packaged (no bulk, no vapes), the strain with most on hand first');
  assert.deepEqual(sj.days[0], { dz: 1700, ts: 500, nb: 400 }, "today is the stock copy: all Distru holds, the part still in testing (a passed result counts as ready), and Nabis's available plus on orders");
  assert.deepEqual([sj.sell, sj.known, tj.sell, tj.known], [100, true, 100, false], "Nabis's pace is its own weeks on hand; a product with none uses the middle pace of its unit type");
  assert.deepEqual(sj.days[1], { dz: 1600, ts: 500, nb: 400 }, 'the next working day: what was in transit arrives at Nabis, Nabis sells a fifth of a week, Distru delivers a fifth of its weekly pace from what is ready');
  assert.deepEqual([sj.days[3], sj.days[4]], [sj.days[2], sj.days[2]], 'nothing sells on a weekend');
  assert.deepEqual([sj.days[5].ts, sj.ev.map(e => [e.day, e.what, e.qty])], [0, [['2026-11-19', 'in', 20], ['2026-11-23', 'lab', 500]]], 'stock in testing can ship after the usual days to a result');
  assert.deepEqual(sj.days[7], { dz: 1200, ts: 0, nb: 320 }, 'a week ahead; a pickup moves nothing to a product Nabis already has 3 weeks of');
  assert.deepEqual([tj.out, tj.days[0].nb, Math.round(tj.days[5].nb), tj.ev.length], ['2026-11-23', 50, 0, 0], 'the day Nabis runs out of a product is marked; an add dated today or before is not counted again');
  assert.deepEqual([t5.days[4].dz, t5.days[5], t5.days[10].ts], [0, { dz: 600, ts: 600, nb: 0 }, 0], 'planned packing lands on its day; pre-rolls are tested after they are rolled');
  const M2 = OH.project({ rows: [{ src: 'distru', strain: 'A', kind: 'jar', qty: 400 }, { src: 'nabis', strain: 'A', kind: 'jar', qty: 30, weeks_on_hand: 1 }], today: '2026-11-18', weeks: 1, picks: ['2026-11-19'] }).get('A', 'jar');
  assert.deepEqual([M2.ev.map(e => [e.day, e.what, e.qty]), M2.days[1]], [[['2026-11-19', 'pick', 60]], { dz: 340, ts: 0, nb: 84 }], "a planned pickup tops Nabis up to 3 weeks of the product's sales from what our distro has ready");
  assert.equal(OH.project({ rows: [], today: '2026-11-18' }).rows.length, 0, 'no stock: no rows');
  // step 1 (Gianni, 2026-11-23, "Yes, build step 1"): what each day sold, so a week's card can say it; the first day a row
  // rests on an estimated packing line, so its weeks from then on carry ≈
  assert.deepEqual([sj.mv.length, sj.mv[0], sj.mv[1], sj.mv[3]], [M.n, { ns: 0, dd: 0 }, { ns: 20, dd: 100 }, { ns: 0, dd: 0 }], 'a day each: what Nabis sold and what Distru delivered (nothing on a weekend)');
  { const e1 = OH.project({ rows: [{ src: 'distru', strain: 'A', kind: 'jar', qty: 10 }], today: '2026-11-18', weeks: 1, adds: [{ day: '2026-11-20', key: 'A', kind: 'jar', qty: 1000, est: true }, { day: '2026-11-22', key: 'A', kind: 'jar', qty: 5 }] }).get('A', 'jar');
    assert.deepEqual([e1.est, sj.est, e1.ev.map(e => [e.day, e.est])], ['2026-11-20', '', [['2026-11-20', true], ['2026-11-22', false]]], 'the first estimated packing line marks the row from its day; a row with none has no mark'); }
  assert.deepEqual(OH.ROLLED, ['5pk', '1g', '1.5g'], 'pre-roll kinds, for planned pre-roll work with no count');
  // review fixes (2026-11-23): a pickup is a move, not a sale; Runs out counts a product Nabis has none of today while our
  // distro has some, never one not made yet; planned work shows only in the weeks it falls in
  { const M3 = OH.project({ rows: [{ src: 'distru', strain: 'A', kind: 'jar', qty: 400 }, { src: 'nabis', strain: 'A', kind: 'jar', qty: 30, weeks_on_hand: 1 }], today: '2026-11-18', weeks: 1, picks: ['2026-11-19'] }).get('A', 'jar');
    assert.deepEqual(M3.mv[1], { ns: 6, dd: 0 }, 'the 60 a pickup moves is not counted as sold');
    const M4 = OH.project({ rows: [{ src: 'distru', strain: 'A', kind: 'jar', qty: 500 }], today: '2026-11-18', weeks: 1, adds: [{ day: '2026-11-20', key: 'C', kind: 'jar', qty: 100 }] });
    assert.deepEqual([M4.get('A', 'jar').out, M4.get('C', 'jar').out], ['2026-11-18', ''], 'out at Nabis today with stock at our distro: Runs out today; not made yet: not out'); }
  { const M5 = OH.project({ rows: [{ src: 'distru', strain: 'A', kind: '5pk', qty: 300 }, { src: 'distru', strain: 'B', kind: '5pk', qty: 100 }], today: '2026-11-18', weeks: 1, picks: ['2026-11-19'], nz: { '5pk': 200 } });
    assert.deepEqual([M5.get('A', '5pk').sell, M5.get('B', '5pk').sell, M5.get('A', '5pk').known, M5.get('A', '5pk').ev.map(e => [e.what, e.qty])], [150, 50, false, [['pick', 300]]],
      "a type Nabis holds none of takes a share of Nabis's own sales of it a week, so a pickup sends some (3 weeks' worth, at most what is ready)"); }
  // step 3 (Gianni, 2026-11-23, "Yes, build step 3", and his answers: bulk sales come off each trim, its share goes to the
  // strains planned to pack or test, names that differ only by a space are one): loose flower by strain, a day at a time
  { const T0 = '2026-11-18', FL = OH.flower({ today: T0, weeks: 2, turn: 5, unit: 8.7, share: { X: 0.5 },
      stock: [{ key: 'A', lb: 5, lab: 'pass' }, { key: 'A', lb: 10, lab: 'pend' }, { key: 'B', lb: 2, lab: 'nt' }, { key: 'C', lb: 6, lab: 'pass' }],
      jobs: [{ id: 'a', day: '2026-11-20', to: '2026-11-21', key: 'A', lb: 8, est: false, kind: 'jar', what: 'Jars A' }, { id: 'c', day: '2026-11-20', to: '2026-11-20', key: 'C', lb: 8, est: true, kind: 'jar', what: 'Jars C' },
        { id: 'd', day: '2026-11-25', to: '2026-11-26', key: 'D', lb: 20, est: false, kind: 'jar', what: 'Jars D' }],
      trims: [{ site: 'X', end: '2026-11-19', lb: 100, strains: ['D', 'E E'], what: 'X trim' }, { site: 'X', end: '2026-11-22', lb: null, strains: ['D'], what: 'X trim 2' }, { site: 'Y', end: '2026-11-22', lb: 50, strains: ['D'], what: 'Y trim' }],
      tests: { EE: ['2026-11-21'] } });
    const fr = k => FL.rows.find(r => r.key === k), ev = (r, w) => r.ev.filter(e => e.what === w).map(e => [e.day, +e.lb.toFixed(2)]);
    assert.deepEqual([fr('A').days[0], fr('B').days[0], fr('B').days[14], fr('A').days[5]], [{ p: 5, w: 10 }, { p: 0, w: 2 }, { p: 0, w: 2 }, { p: 10, w: 0 }],
      'today is Distru by lab state; pending passes after the turn; never tested never passes by itself');
    assert.deepEqual([ev(fr('A'), 'take'), fr('A').out, +fr('A').shortLb.toFixed(2), fr('A').ev.find(e => e.what === 'short').hard], [[['2026-11-20', 5]], '2026-11-20', 3, true],
      "a jar job takes only passed flower; one sized on the sheet that gets under 90% is short from its first day");
    assert.deepEqual([fr('C').out, fr('C').soft, fr('C').ev.find(e => e.what === 'short').hard], ['', true, false], 'an estimated job that got some is a soft short, never the amber Runs out');
    assert.deepEqual([ev(fr('EE'), 'land'), ev(fr('D'), 'land'), ev(FL.rows.find(r => !r.key), 'land'), fr('EE').show, ev(fr('EE'), 'pass'), ev(FL.rows.find(r => !r.key), 'pass'), fr('D').out],
      [[['2026-11-19', 8.7]], [], [['2026-11-19', 41.3]], 'E E', [['2026-11-26', 8.7]], [], '2026-11-25'],
      "a trim's share (lb x the site's share) goes to its strains planned to test or pack: a strain only tested gets a usual job and passes the turn after its testing day; a jar job that ends before the flower could pass gets none (and comes up short); the rest is other strains, never passed; one name across spaces");
    assert.deepEqual(FL.cant.map(c => c.what), ["X trim 2: no pound estimate yet", "Y trim: how much of its trims usually reaches the distro isn't read"], "a trim without an estimate or a known share is said, never counted"); }
  { const FN = OH.flower({ today: '2026-11-18', weeks: 2, turn: 5, unit: 8.7, share: { X: 0.5 }, stock: [{ key: 'F', lb: 6, lab: 'pass' }],
      jobs: [{ id: 'f', day: '2026-11-28', to: '2026-11-29', key: 'F', lb: 5, kind: 'jar', what: 'Jars F' }, { id: 'g', day: '2026-11-28', to: '2026-11-29', key: 'G', lb: 5, kind: 'jar', what: 'Jars G' }],
      trims: [{ site: 'X', end: '2026-11-18', lb: 40, moved: 4, strains: [{ key: 'F', lights: 2, lb: 13 }, { key: 'G', lights: 4, lb: 27 }], what: 'X trim' }], tests: { F: ['2026-11-20'], G: ['2026-11-20'] } });
    const fn = k => FN.rows.find(r => r.key === k), lands = r => r ? r.ev.filter(e => e.what === 'land').map(e => [e.day, +e.lb.toFixed(2)]) : null;
    assert.deepEqual([lands(fn('F')), lands(fn('G')), lands(FN.rows.find(r => !r.key)), fn('F').out, fn('G').out], [[], [['2026-11-19', 5]], [['2026-11-19', 11]], '', ''],
      "a strain that already holds what its jobs need gets none; a trim ending today lands tomorrow, less what Metrc already moved from it (40 x 0.5 - 4 = 16: 5 to G, 11 other)"); }
  { const FP = OH.flower({ today: '2026-11-18', weeks: 2, stock: [{ key: 'P', lb: 10, lab: 'nt' }, { key: 'P', lb: 10, lab: 'pend' }],
      jobs: [{ id: 'r', day: '2026-11-19', to: '2026-11-19', key: 'P', lb: 10, kind: 'pre', what: 'Pre-rolls' }, { id: 'j', day: '2026-11-30', to: '2026-12-01', key: 'P', lb: 10, kind: 'jar', what: 'Jars P' }] }).rows[0];
    assert.deepEqual([FP.out, FP.days[14]], ['', { p: 0, w: 0 }], 'pre-rolls take never-tested flower first, so the pending flower passes for the jars');
    { const g = (o, k) => OH.flower(Object.assign({ today: '2026-11-18', weeks: 2, turn: 5, lag: 11, unit: 8.7, share: { X: 1 } }, o)).rows.find(r => r.key === k);
      const two = g({ stock: [{ key: 'B', lb: 2, lab: 'nt' }], jobs: [{ id: 'b', day: '2026-11-21', to: '2026-11-21', key: 'B', lb: 2, kind: 'pre', what: 'Pre B' }, { id: 'c', day: '2026-11-28', to: '2026-11-29', key: 'C', lb: 9, kind: 'jar', what: 'Jars C' }],
        trims: [{ site: 'X', end: '2026-11-20', lb: 10, strains: [{ key: 'B', lb: 10, lights: 5 }, { key: 'C', lb: 10, lights: 5 }], what: 'T' }], tests: { C: ['2026-11-22'] } }, 'C');
      const tst = g({ jobs: [{ id: 'a', day: '2026-11-20', to: '2026-11-22', key: 'A', lb: 5, kind: 'jar', what: 'Jars A' }], trims: [{ site: 'X', end: '2026-11-20', lb: 10, strains: [{ key: 'A', lb: 10, lights: 5 }], what: 'T' }], tests: { A: ['2026-11-21'] } }, 'A');
      assert.deepEqual([two.out, tst.ev.filter(e => e.what === 'land').map(e => +e.lb.toFixed(2)), tst.ev.filter(e => e.what === 'pass').map(e => e.day)], ['', [8.7], ['2026-11-26']],
        "a strain's never-tested flower covers its pre-roll job, so the trim goes where it's needed; a tested strain with only an earlier job still gets a usual job"); }
    assert.deepEqual(OH.flower({ today: '2026-11-18', weeks: 2, tests: { 'FLASH BANG': ['2026-11-25'], FLASHBANG: ['2026-12-05'] }, share: { X: 1 }, unit: 5,
      trims: [{ site: 'X', end: '2026-11-19', lb: 5, strains: ['FLASH BANG'], what: 'X' }] }).rows[0].ev.filter(e => e.what === 'pass').map(e => e.day), ['2026-11-30'], 'testing days of spellings that differ by a space are kept together'); }
  assert.deepEqual([[{ day: '2026-12-08', to: '2026-12-16' }, '2026-12-14', '2026-12-21'], [{ day: '2026-12-08', to: '2026-12-16' }, '2026-12-21', '2026-12-28'], [{ day: '2026-12-21' }, '2026-12-14', '2026-12-21'], [{ day: '2026-12-14' }, '2026-12-14', '2026-12-21']].map(a => OH.inWeek(...a)),
    [true, false, true, false], 'planned work falls in a week when any of its days does (the week runs from the day after `from` to `to`)');
  const fnH = name => { const i = html.indexOf('function ' + name + '('); assert.ok(i >= 0, name); return html.slice(i, html.indexOf('\n}\n', i) + 2); };
  const fI = fnH('ohInput'), fO = fnH('renderOnHand');
  assert.match(html, /<button[^>]*data-view="onhand"[^>]*data-beta/, 'the On hand tab keeps data-beta until its owner says it is ready');
  assert.ok(/STYLED_VIEWS = \[[^\]]*'onhand'/.test(html) && /onhand: \(\) => renderOnHand\(\)/.test(html) && /if \(S\.view === 'onhand' && sb\) \{ if \(!S\.invAt && !S\.invErr\) loadInventory\(true\);/.test(html), 'the page is wired: its look, its render, its reads');
  assert.ok(/testing\.has\(kind \+ '\|' \+ l\.strain\) && first <= PIPE\.addDays\(today, 7\)/.test(fI) && /e\.kind === 'pickup' && e\.date > today/.test(fI) && /k\.w < mon && k\.d && k\.d\.u\)\.slice\(-3\)/.test(fI) && /est: l\.lbs == null/.test(fI),
    "the projection's inputs: planned packing not already in testing at Distru (≈ when the sheet has no count), the sheet's pickups still to come, Distru's last 3 full weeks");
  assert.ok(/<th class="ro">Runs out<\/th>/.test(fO) && /const byOut = /.test(fO) && /byOut\(a, b\) \|\|/.test(fO) && !/--h:/.test(fO) && !/--h\)/.test(html.slice(html.indexOf('.oh-t{'), html.indexOf('.oh-note{'))),
    'a Runs out column, the soonest first; no tint by size (amber is the only colour that draws the eye)');
  assert.ok(/<em class="oh-add">\$\{x\.add >= 0\.5 \? '\+' \+ n0\(x\.add\) : ''\}/.test(fO) && /x\.est \? '≈ ' : ''/.test(fO) && /data-oh="wk" data-id="\$\{esc\(r\.id\)\}@\$\{j\}"/.test(fO) && /week\(r, sw\)/.test(fO) && /data-oh="cant"/.test(fO) && /blind\.push/.test(fI) && /PRE-\?ROLLS\?/.test(fI),
    "a purple +N where planned packing lands, ≈ on weeks that rest on an estimate, a week's own card, and planned pre-roll work with no count said");
  assert.ok(/data-go="\$\{esc\(weekOf\(d\)\)\}"/.test(fO) && /B\.some\(b => OH\.inWeek\(b, dayAt\(W\[j - 1\]\), dayAt\(W\[j\]\)\)/.test(fO) && /const notWork = t => !!ACT\.jobOf\(t\)/.test(fI) && /!notWork\(String\(it\.title\)\)/.test(fI) && /if \(kind && inTest\.has/.test(fI),
    "the schedule link opens the week it names; +? only in the weeks the work falls in; one-off jobs and supply lines aren't planned work; a line already in testing isn't can't-tell");
  assert.ok(ACT.jobOf('PREROLLS FOR CARLOS') && !ACT.jobOf('PREROLLS FOR JAN'), 'a job for someone in particular is told apart from a month');
  assert.ok(/e\.target\.closest\('\[data-oh\]'\)\.click\(\)/.test(html) && /const id = c\.dataset\.oh === 'cant' \? 'cant' : c\.dataset\.id; S\.ohOpen = S\.ohOpen === id \? '' : id;/.test(html), 'a week cell opens by click or key, one card at a time');
  assert.ok(/I\.fl/.test(fO) && /OH\.flower\(Object\.assign\(\{ today, weeks: OH\.WEEKS \}, I\.fl\)\)/.test(fO) && /data-id="flower"/.test(fO) && /lab: \/\^PASS\/\.test\(st\) \? 'pass' : \/\^\(PENDING\|SUBMITTED\)\/\.test\(st\) \? 'pend' : 'nt'/.test(fI) && /\\btrim\\b\/i\.test/.test(fI) && /to_distro/.test(fI),
    "the flower rows: Distru's bulk by lab state (NOT_TESTED is not pending; trim is not flower), the grow's moved share from the Metrc lots, drawn above the packed rows");
  assert.equal(/^(PENDING|SUBMITTED)/.test('NOT_TESTED'), false, 'NOT_TESTED never reads as pending');
  assert.ok(/OH\.project\(I\)/.test(fO) && /if \(!S\.inv \|\| !M\.rows\.length\)/.test(fO) && /data-oh="row"/.test(fO) && /data-oh="kind"/.test(fO) && /if \(on\) for \(const r of K\.rs\)/.test(fO) && /tabindex="0"/.test(fO) && !/<select/.test(fO) && !/price|dollar|revenue|\$\{?\s*usd/i.test(fO + fI), 'the table: nothing without the stock counts, rows open by click or key, no plain select, units only');
  // step 4 (Gianni, 2026-11-24, "Yes, start step 4", and his answers: part counts may show, never prices; parts on the way
  // come from the Order Tracker, on the ship date plus the supplier's usual days for that transport; parts the supply tab
  // can't place are left out and listed): packaging, units the parts on hand can pack
  { const ordSrc = html.split('/* ===== ORDER TRACKER PARSER START =====')[1].split('/* ===== ORDER TRACKER PARSER END ===== */')[0];
    const ORD = new Function('PIPE', '/*' + ordSrc + '; return ORD;')(PIPE), T0 = '2026-11-24', q = s => '"' + s.replace(/"/g, '""') + '"';
    const line = (inv, desc, st, ship, deliv, tr, qty) => [inv, '', '', q(desc), st, '', ship, deliv, '', tr, q(qty), q('$1,234.00'), q('$99.00')].join(',');
    const csv = ['Order Tracker - CA,,,,,,,,,,,,', 'Invoice No.,PO Number,Category,Desc.,Order Status,Freight Status,Ship Date,Delivery Date,Due Date,Transportation,QTY in Unit,Total Price,Paid to Date',
      line('INV-A1', 'Wizard Trees - Pound Bag x 1k', 'Delivered', '9/1/2026', '9/25/2026', 'By Ocean', '1,000'), line('INV-A2', 'Mylar x 1k', 'Delivered and Full Paid', '9/2/2026', '9/27/2026', 'By Ocean', '1,000'),
      line('INV-A3', 'Mylar x 1k', 'Delivered', '9/3/2026', '10/3/2026', 'By Ocean', '1,000'), line('INV-A4', 'Labels x 1k', 'Delivered', '10/1/2026', '10/3/2026', 'By Express', '1,000'),
      line('INV-A5', 'Labels x 1k', 'Delivered', '10/2/2026', '10/6/2026', 'By Express', '1,000'),
      line('INV-1', 'Wizard Trees - 3.5g Flower Jar Purple CA * 16ct x 32k', 'Shipped - In Transit', '11/14/2026', '', 'By Ocean', '32,000'),
      line('INV-2', 'Wizard Trees 0.7g x 5 Multipack Preroll Bundle CA x 20k\n(Jar / Insert  / Cap / Seal / 10CT Master Case / Cone x 5)', 'In Production', '11/20/2026', '', '', '20,000'),
      line('INV-3', 'Wizard Trees - 3.5g Flower Label for Jar x 25k (Wizzy / Tide x 10k each, Gravitude x 5k)', 'Shipped - In Transit', '11/22/2026', '', 'By Express', '25,000'),
      line('INV-4', 'Wizard Trees - 3.5g Flower Label - Master Case Label x 3k (Wizzy / Tide / Zoza)', 'Shipped - In Transit', '10/1/2026', '', 'By Ocean', '3,000'),
      line('INV-5', 'Wizard Trees 1.0g Single Preroll Tube Purple Bundle CA x 30k\n(Tube / Insert  / Cap / Seal / 10CT Master Case / Cone x 1)', 'In Production', '', '', '', '30,000'),
      line('INV-6', 'Wizard Trees - 3.5g (0.7g * 5) Multipack Preroll Label Jar Label CA x 80k (16 flavours x 5k)', 'Shipped - In Transit', '11/20/2026', '', 'By Air', '80,000'),
      line('INV-7', 'Wizard Trees - QR Label Security Sticker All States x 250k', 'Shipped - In Transit', '11/23/2026', '', 'By Express', '250,000'),
      line('INV-8', 'Wizard Trees Security Labels - 150k', 'Ready to Ship', '11/30/2026', '', 'By Air', '150,000'),
      line('INV-9', 'Wizard Trees - 3.5g Flower Mylar Bag - Tide CA x 20k', 'In Production', '12/1/2026', '', '', '20,000'),
      line('INV-10', 'Wizard Trees - 3.5g Flower Jar Purple CA * 16ct x 16k', 'Delivered', '11/1/2026', '', 'By Ocean', '16,000')].join('\n');
    const R = ORD.parse(csv), tr = ORD.transit(R, T0), A = ORD.arrivals(R, T0, tr), it = inv => A.items.filter(x => x.inv === inv).map(x => [x.kind, x.part, x.key, x.n, x.day, x.est, x.ct]);
    assert.deepEqual([R.length, Object.keys(R[0]).sort(), R.some(r => JSON.stringify(r).includes('1,234') || JSON.stringify(r).includes('99'))], [15, ['deliv', 'delivText', 'desc', 'inv', 'mode', 'po', 'qty', 'ship', 'status'], false],
      "the tracker keeps an order's invoice and PO, words, status, dates, transport and quantity, never its money");
    assert.deepEqual([tr.by.ocean, tr.by.express, tr.all, tr.days('ocean'), tr.days('express'), tr.days('')], [{ days: 25, late: 30, n: 3 }, { days: 3, late: 4, n: 2 }, { days: 24, late: 30, n: 5 }, 25, 24, 24],
      "the usual days from ship to delivery (the middle) and the day 9 in 10 are here by, of a transport's delivered orders (3 or more), else of every transport's");
    assert.deepEqual(it('INV-1'), [['jar', 'jar', '', 32000, '2026-12-09', false, 0], ['jar', 'lid', '', 32000, '2026-12-09', false, 0], ['jar', 'case', '', 2000, '2026-12-09', false, 16]], 'a jar order brings jars, lids and its master cases, on its ship date plus the usual days');
    assert.deepEqual(it('INV-2'), [['5pk', 'jar5', '', 20000, '2026-12-18', true, 0], ['5pk', 'lid5', '', 20000, '2026-12-18', true, 0], ['5pk', 'case', '', 2000, '2026-12-18', true, 10], ['5pk', 'cones', '', 100000, '2026-12-18', true, 0]],
      "a 5-pack bundle: jars, caps, 10ct cases and five cones each; still being made with its ship date past: from today, marked ≈");
    assert.deepEqual(it('INV-3').map(x => [x[2], x[3], x[4]]), [['WIZZY', 10000, '2026-12-16'], ['TIDE', 10000, '2026-12-16'], ['GRAVITIDE', 5000, '2026-12-16']], "a label order's strains, each with its own count (the tracker's Gravitude is Gravitide)");
    assert.deepEqual([it('INV-8'), it('INV-7'), it('INV-9'), it('INV-10')], [[['jar', 'verify', '', 150000, '2026-12-24', true, 0]], [], [], []], 'security labels are the verification stickers (ready to ship is not shipped: ≈; a transport with too few delivered orders takes every transport\'s days); the QR sticker, mylars and delivered orders bring nothing counted');
    assert.deepEqual([A.cant.map(c => [c.why, c.inv]), A.late.map(L => [L.inv, L.due, L.items.length])], [[['noship', 'INV-5'], ['odd', 'INV-6']], [['INV-4', '2026-10-26', 3]]],
      "an order past the day 9 in 10 are here by, not delivered, is late (the parts model decides); one with no ship date, or whose strains aren't named, is said");
    // review fixes (2026-11-24): the supplier's real wordings
    const pp = (dsc, q) => { const p = ORD.parts(dsc, q); return [p.items.map(x => [x.kind, x.part, x.key, Math.round(x.n), x.ct]), p.odd.length, p.away.length]; };
    assert.deepEqual(pp('Wizard Trees 0.7g x 5 Multipack Preroll Bundle CA x 20k\n(Jar / Insert / Cap / Seal / 10CT Master Case / Cone x 5)\nWizard Trees 1.0g Single Preroll Tube Purple Bundle CA x 20k\n(Tube / Insert / Cap / Seal / 10CT Master Case / Cone x 1)', 40000),
      [[['5pk', 'jar5', '', 20000, 0], ['5pk', 'lid5', '', 20000, 0], ['5pk', 'case', '', 2000, 10], ['5pk', 'cones', '', 100000, 0], ['1g', 'case', '', 2000, 10], ['1g', 'cones', '', 20000, 0]], 0, 0], 'a two-bundle order: each line its own count (never the "x 5" of "0.7g x 5")');
    assert.deepEqual([pp('Wizard Trees - 3.5g Flower Jar Purple CA * 16ct x 50k (Verification stickers required)', 50000)[0].map(x => x[1]), pp('Wizard Trees - 3.5g Flower Jar and Cap Purple with 16ct Master Cases - 10K (Ship to Israel)', 10000), pp('Wizard Trees - 3.5g Flower Jars - White FL', 9000)[2],
      pp('Wizard Trees AIO Case-Security Labels - Roll Pack (The Small One) - 50K pcs', 50000), pp('Wizard Trees Custom Seal for 0.7g Multipack Preroll Jar and 1.0g Preroll Tube - 200K ea', 400000)],
      [['jar', 'lid', 'case'], [[], 0, 1], 1, [[], 0, 0], [[], 0, 0]], 'a note in brackets is not the order; another state or destination is said, never counted; vape case labels and seals are not jar parts');
    assert.deepEqual([pp('Wizard Trees CA 10ct Master Cases for 0.7g Multipack Prerolls & 1.5g Prerolls - 1K ea', 2000)[0], pp('Wizard Trees 1.0g Preroll - 10ct Master Case  and Case Insert -1000pcs ea', 1000)[0], pp('Wizard Trees - 3.5g Flower Master Case 32ct All States x 1.1k', 1100)[0]],
      [[['5pk', 'case', '', 1000, 10]], [['1g', 'case', '', 1000, 10], ['1g', 'insert', '', 1000, 10]], [['jar', 'case', '', 1100, 32]]], 'a master-case order brings cases (and case inserts) for each unit type it names, never jars');
    assert.deepEqual([pp('Wizard Trees - 3.5g Flower Label for Jar x 20k (Wizzy / Tide x 10k each) (CA)', 20000)[0].map(x => x[2]), pp('Wizard Trees - 3.5g Flower Jar Purple (AZ) * 16ct x 50k', 50000),
      pp('Wizard Trees - 3.5g Flower Label Jar Label CA x 10k (New Yorker / Wizzy x 5k each)', 10000)[0].map(x => x[2]), pp('Wizard Trees CA 1.0g Preroll Labels + Compliance Labels - 10k ea (Wizzy / Tide x 5k each)', 20000)[1],
      pp('Wizard Trees CA 1.5g budtender bags 3.8x4.5 inch - 10k\nWizard Trees - Pound Bag x 1k', 11000)[0], pp('Wizard Trees - 3.5g Flower Label for Jar x 20k (Wizzy / Tide x 10k each）', 20000)[0].length,
      pp('Wizard Trees - 3.5g Flower Label - Master Case Label x 2k (Zangbanger V2 x 1k, Smoothie #6 / Black Light 27 x 0.5k each)', 2000)[0].map(x => [x[2], x[3]]), pp('Wizard Trees - 3.5g Flower Label for Jar x 5k (Wizzy x 2.5kpcs, Tide x 2,500pcs)', 5000)[0].map(x => x[3])],
      [['WIZZY', 'TIDE'], [[], 0, 1], ['NEW YORKER', 'WIZZY'], 1, [['bud', 'bag', '', 10000, 0]], 2, [['ZANGBANGER', 1000], ['SMOOTHIE #6', 500], ['BLACK LIGHT 27', 500]], [2500, 2500]],
      "a destination in brackets is a note (or away, on a jar order); New Yorker is a strain; labels joined with compliance stickers are said; a size like 3.8x4.5 inch or 2.5kpcs reads right; full-width brackets pair; V2 is the strain's");
    assert.deepEqual([pp('Wizard Trees - 3.5g (0.7g * 5) Multipack Preroll Label Jar Label CA x 10k (Zoza / Wizzy x 5k each)', 10000)[0], pp('Wizard Trees CA 0.7g Preroll Tube Labels x 8k (Zoza / Wizzy x 4k each)', 8000)[1]],
      [[['5pk', 'label', 'ZOZA', 5000, 0], ['5pk', 'label', 'WIZZY', 5000, 0]], 1], "5-pack labels read the strains' bracket, not the size's; 0.7g tube labels aren't placed, so they are said");
    { const sp = (st, po, q, ship) => ({ inv: 'S', po, desc: 'Wizard Trees - 3.5g Flower Jar Purple CA * 16ct x 1k', status: st, ship, mode: 'ocean', qty: q });
      const A3 = ORD.arrivals([sp('Partial Ship', '26112001', 50000, '2026-11-20'), sp('Shipped - In Transit', '26112001-1', 30000, '2026-11-20'), sp('In Production', '26112001-2', 20000, '2026-12-05')], T0, tr);
      const A4 = ORD.arrivals([sp('Partial Ship', '26112001', 50000, '2026-11-20'), sp('Shipped - In Transit', '26112001-1', 30000, '2026-11-20')], T0, tr);
      const A5 = ORD.arrivals([sp('Shipped - In Transit', '', 1000, '2026-10-27'), Object.assign(sp('Shipped - In Transit', '', 1000, '2026-11-14'), { deliv: '2026-11-21' }), Object.assign(sp('In Transit', '', 1000, ''), { status: 'Shipped', delivText: 'Partially Delivered' })], T0, tr);
      assert.deepEqual([A3.items.filter(x => x.part === 'jar').map(x => [x.how, x.from || '']), A5.items.filter(x => x.part === 'jar').map(x => [x.how, x.due, x.lateDay]), A5.late.map(L => L.by)], [[['ship', ''], ['made', '2026-12-05']], [['past', '2026-11-21', '2026-11-26']], ['deliv']],
        'each order says how it lands: shipped, still being made (from its ship date or today), past its usual day (until the day 9 in 10 are here by), or late by its delivery date');
      assert.deepEqual([A3.items.filter(x => x.part === 'jar').map(x => [x.n, x.day]), A4.cant.map(c => c.why), A5.items.filter(x => x.part === 'jar').map(x => [x.day, x.est]), A5.late.map(L => L.due), A5.cant.map(c => c.why)],
        [[[30000, '2026-12-15'], [20000, '2026-12-30']], ['split'], [['2026-11-25', true]], ['2026-11-21'], ['part']],
        "a split order counts its shipments, not the whole too (the rest is said); past its usual day it lands tomorrow (≈) until the day 9 in 10 are here by; a past delivery date not marked delivered is late; partly delivered is said"); }
    assert.deepEqual(ORD.parts('Wizard Trees - 3.5g Flower Label - Master Case Label x 3k (Wizzy / Tide / Zoza)', 3000).items.map(x => [x.part, x.key, x.n, x.est]), [['clabel', 'WIZZY', 1000, true], ['clabel', 'TIDE', 1000, true], ['clabel', 'ZOZA', 1000, true]], 'strains with no counts share the order equally, marked ≈');
    const sup = [['Jar - 3.5g', 'JAR', 1000], ['Lid - 3.5g', 'LID', 900], ['Verification Stickers', 'LABEL', 500], ['Case Pack - 3.5g Jar (16ct)', 'CASE PACK', 10], ['Case Pack - 3.5g Jar (32ct)', 'CASE PACK', 5],
      ['Insert - 3.5g Jar (16ct)', 'INSERT', 100], ['Wizzy - 3.5g - Jar Label', 'LABEL', 300], ['Wizzy - Case Label', 'LABEL', 100], ['Antidote - 3.5g - Label', 'LABEL', 50], ['Black Light - 3.5g - Jar Label', 'LABEL', 70],
      ['Black Light - 3.5g - Label', 'LABEL', 9999], ['Black Light - Case Label', 'LABEL', 10], ['Antidote - Case Label', 'LABEL', 10], ['Jungle Juice - 5pk - Preroll Label', 'PRE-ROLL LABEL', 40], ['Preroll Jar - 5pk', 'JAR', 100], ['Preroll Lid - 5pk', 'LID', 100],
      ['Preroll Papers - 5pk', 'PREROLL', 1000], ['Case Pack - 5pk Preroll (10ct, Purple)', 'CASE PACK', 5], ['Insert - 5pk Preroll (10ct)', 'INSERT', 20], ['Black Light - 3.5g - Mylar V2', 'MYLAR', 5000]].map(([name, cat, total]) => ({ name, cat, total }));
    const d = k => PIPE.addDays(T0, k), PK = OH.packaging({ today: T0, weeks: 1, sup,
      adds: [{ day: d(1), key: 'WIZZY', kind: 'jar', qty: 200, what: 'Jars A' }, { day: d(2), key: 'WIZZY', kind: 'jar', qty: 200, est: true, what: 'Jars B' }, { day: d(3), key: 'ANTIDOTE', kind: 'jar', qty: 40, what: 'Jars C' },
        { day: d(3), key: 'SUNSTONE', kind: 'jar', qty: 10, what: 'Jars C' }, { day: d(4), key: 'BLACK LIGHT', kind: 'jar', qty: 10, what: 'Jars D' }, { day: d(2), key: 'ANTIDOTE', kind: '5pk', qty: 60, what: 'Pre-rolls' },
        { day: d(1), key: 'X', kind: '1.5g', qty: 100, what: 'Pre-rolls' }, { day: T0, key: 'WIZZY', kind: 'jar', qty: 999, what: 'Jars today' }],
      orders: [{ kind: 'jar', part: 'verify', n: 1000, day: d(2), inv: 'INV-8' }, { kind: 'jar', part: 'label', key: 'WIZZY', n: 500, day: d(5), inv: 'INV-3' }, { kind: 'jar', part: 'case', ct: 32, n: 2, day: d(1), inv: 'INV-1' }] });
    const K = k => PK.kinds.find(x => x.kind === k), pt = (k, id) => K(k).parts.find(p => p.id === id), st = (k, key) => K(k).strains.find(s => s.key === key);
    assert.deepEqual([PK.kinds.map(x => x.kind), K('jar').parts.map(p => p.id), K('jar').days[0], pt('jar', 'case').days[0], pt('5pk', 'cones').days[0], pt('5pk', 'case').days[0]], [['jar', '5pk'], ['jar', 'lid', 'verify', 'case', 'insert'], 320, 320, 200, 50],
      "a unit type's parts by the tab's own rows (a 16ct case covers 16 jars, a 32ct 32, a cone a fifth of a 5-pack); its row is the least of them; no row for 1g or pouch parts: no row for them");
    assert.deepEqual([pt('jar', 'verify').days.slice(0, 4), pt('jar', 'verify').ev.map(e => [e.day, e.what, e.n])], [[500, 300, 1100, 1050], [[d(1), 'take', 200], [d(2), 'in', 1000], [d(2), 'take', 200], [d(3), 'take', 40], [d(3), 'take', 10], [d(4), 'take', 10]]],
      "orders land first, then the day's planned packing takes a part per unit; packing dated today or before is not counted again");
    assert.deepEqual([pt('jar', 'case').days[1], pt('jar', 'case').out, pt('jar', 'case').outEst, pt('jar', 'case').ev.filter(e => e.what === 'short').map(e => [e.day, e.need, e.got])], [184, d(2), true, [[d(2), 200, 184], [d(3), 40, 0], [d(3), 10, 0], [d(4), 10, 0]]],
      "an order's 32ct cases land on the 32ct row; a part with too few is short that day (≈ when the packing line is an estimate), and every line after it");
    assert.deepEqual([st('jar', 'WIZZY').parts.map(p => [p.id, p.rows.map(r => r.name), p.days[0]]), st('jar', 'WIZZY').out, st('jar', 'WIZZY').days.slice(0, 3), st('jar', 'WIZZY').parts[0].ev.filter(e => e.what === 'in')[0].day],
      [[['label', ['Wizzy - 3.5g - Jar Label'], 300], ['clabel', ['Wizzy - Case Label'], 1600]], d(2), [300, 100, 0], d(5)], "a planned strain's own jar and case labels (one case label a 16ct case); short when a line needs more; an order's labels land on its strain");
    assert.deepEqual([st('jar', 'ANTIDOTE').parts[0].rows.map(r => r.name), st('jar', 'BLACKLIGHT').parts[0].rows.map(r => r.name), st('5pk', 'ANTIDOTE').parts[0].rows.map(r => r.name), st('5pk', 'ANTIDOTE').out, pt('5pk', 'case').out],
      [['Antidote - 3.5g - Label'], ['Black Light - 3.5g - Jar Label'], ['Jungle Juice - 5pk - Preroll Label'], d(2), d(2)], "a strain's Jar Label rows, else its Label rows (never its mylar's); Jungle Juice is Antidote");
    assert.deepEqual([K('jar').out, K('jar').outEst, K('jar').outPart, K('jar').outShow, K('jar').nShort], [d(2), true, 'Master cases', '', 2], "the unit type's Runs short is its first short part (a strain's labels too)");
    assert.deepEqual(PK.cant.map(c => [c.kind, c.why, c.part || '', c.show || '', c.n || 0]).filter(c => c[1] !== 'norow'), [['1.5g', 'noparts', '', '', 100], ['jar', 'nolabel', 'jar labels', 'SUNSTONE', 0], ['jar', 'nolabel', 'case labels', 'SUNSTONE', 0],
      ['jar', 'uncounted', 'its QR sticker', '', 0], ['5pk', 'uncounted', 'its second sticker and its seal', '', 0]], "what isn't counted is said: 1.5g pre-rolls, a strain with no label row, the parts the tab has no row for");
    assert.deepEqual(OH.packaging({ today: T0, sup: [] }).kinds, [], 'no supply tab rows: no packaging rows');
    // review fixes (2026-11-24): a late order the tab can't hold yet lands tomorrow; pre-labeled pre-roll jars go first; ≈
    // carries to a short that rests on an earlier estimate; the pouches' case pack is said
    { const sup2 = [['Jar - 3.5g', 'JAR', 1000], ['Lid - 3.5g', 'LID', 1000], ['Verification Stickers', 'LABEL', 1000], ['Case Pack - 3.5g Jar (16ct)', 'CASE PACK', 100], ['Insert - 3.5g Jar (16ct)', 'INSERT', 100],
        ['Wizzy - 3.5g - Jar Label', 'LABEL', 400], ['Wizzy - Case Label', 'LABEL', 100], ['Tide - 3.5g - Jar Label', 'LABEL', 9000], ['Tide - Case Label', 'LABEL', 100],
        ['Preroll Jar - 5pk', 'JAR', 100], ['Preroll Lid - 5pk', 'LID', 1000], ['Preroll Papers - 5pk', 'PREROLL', 10000], ['Case Pack - 5pk Preroll (10ct, Purple)', 'CASE PACK', 100], ['Insert - 5pk Preroll (10ct)', 'INSERT', 100],
        ['Black Magic - 5pk - Preroll Jar', 'PRE-LABELED JAR', 300], ['Black Magic - 5pk - Preroll Label', 'PRE-ROLL LABEL', 50], ['Budtender Sample - 1.5g', 'POUCH', 100], ['Label - 2.1 x 1 (STIIIZY Case/Budtender Batch)', 'LABEL', 100], ['Case Pack - 1.5g Budtender Sample', 'CASE PACK', 10]].map(([name, cat, total]) => ({ name, cat, total }));
      const lab = (key, n) => ({ kind: 'jar', part: 'label', key, n, inv: 'INV-L', what: 'jar labels' });
      const PK2 = OH.packaging({ today: T0, weeks: 1, sup: sup2,
        adds: [{ day: d(2), key: 'WIZZY', kind: 'jar', qty: 900, est: true, what: 'Jars E' }, { day: d(3), key: 'TIDE', kind: 'jar', qty: 300, what: 'Jars F' }, { day: d(2), key: 'BLACK MAGIC', kind: '5pk', qty: 380, what: 'Pre-rolls' }, { day: d(2), key: 'WIZZY', kind: 'bud', qty: 10, est: true, what: 'Jars E' }],
        late: [{ inv: 'INV-L', what: 'jar labels', ship: '2026-11-10', due: '2026-11-14', mode: 'express', items: [lab('WIZZY', 5000), lab('TIDE', 5000)] }, { inv: 'INV-M', what: 'jar labels', ship: '2026-11-10', due: '2026-11-14', mode: 'express', items: [lab('TIDE', 5000)] }] });
      const K2 = k => PK2.kinds.find(x => x.kind === k), s2 = (k, key) => K2(k).strains.find(s => s.key === key), p2 = (k, id) => K2(k).parts.find(p => p.id === id);
      assert.deepEqual([PK2.cant.filter(c => c.inv).map(c => [c.why, c.inv]), s2('jar', 'WIZZY').parts[0].ev.filter(e => e.what === 'in').map(e => [e.day, e.n, e.est, e.how === 'overdue'])],
        [[['overdue', 'INV-L'], ['late', 'INV-M']], [[d(1), 5000, true, true]]], "a late order the tab holds less of (Wizzy's 400 jar labels against 5,000) isn't counted there yet: it lands tomorrow (≈); one the tab could hold may already be counted, and isn't added");
      assert.deepEqual([s2('5pk', 'BLACKMAGIC').parts.map(p => [p.id, p.days[0], p.days[2]]), p2('5pk', 'jar5').days[2], p2('5pk', 'lid5').days[2], s2('5pk', 'BLACKMAGIC').days[0], s2('5pk', 'BLACKMAGIC').out],
        [[['prejar', 300, 0], ['label', 50, 0]], 20, 620, 350, d(2)], "a strain's pre-labeled jars go first, for the jar and its label; the rest (80) takes plain jars and labels, and 50 labels come up short; lids and cones take all 380; the row adds the two");
      assert.deepEqual([p2('jar', 'jar').out, p2('jar', 'verify').out, p2('jar', 'verify').outEst, K2('jar').outEst], [d(3), d(3), true, true], "a firm line short only because an estimated line used the part first carries ≈");
      assert.deepEqual(PK2.cant.filter(c => c.why === 'nosize').map(c => c.part), ['Case Pack - 1.5g Budtender Sample'], "the pouches' case pack is on the tab, but not how many a case holds: said");
      // round two (2026-11-24): a late order the tab took in and has since used isn't added again; a strain whose
      // pre-labeled jars cover its line isn't said to miss a label row
      const lateW = used => OH.packaging({ today: T0, weeks: 1, sup: sup2, used, late: [{ inv: 'INV-U', what: 'jar labels', due: '2026-11-16', by: 'p90', items: [lab('TIDE', 9500)] }] }).cant.filter(c => c.inv).map(c => c.why);
      assert.deepEqual([lateW([]), lateW([{ day: '2026-11-20', kind: 'jar', key: 'TIDE', n: 600 }]), lateW([{ day: '2026-11-10', kind: 'jar', key: 'TIDE', n: 600 }])], [['overdue'], ['late'], ['overdue']],
        "Tide's 9,000 jar labels against an order of 9,500: not counted yet; with 600 used since its due day, the tab could have held it (9,600), so it may already be counted");
      const nl = qty => OH.packaging({ today: T0, weeks: 1, sup: sup2.concat([{ name: 'Orange Magic - 5pk - Preroll Jar', cat: 'PRE-LABELED JAR', total: 500 }]), adds: [{ day: d(2), key: 'ORANGE MAGIC', kind: '5pk', qty, what: 'Pre-rolls' }] }).cant.filter(c => c.why === 'nolabel').map(c => c.show);
      assert.deepEqual([nl(400), nl(600)], [[], ['ORANGE MAGIC']], "no label row is said only once a line needs more than the strain's pre-labeled jars"); }
    // the page: the Order Tracker's address comes from the database, never this file; its money is never kept or cached
    const fL = fnH('loadOrders'), fA = fnH('adOrders'), fAO = fnH('adminOrders'), fC = fnH('ohPkCant');
    assert.ok(/sb\.rpc\('pipeline_order_tracker'\)/.test(fL) && /ORD\.parse\(t\)/.test(fL) && !/localStorage/.test(fL) && !/17dD4Y/.test(html) && /Date\.now\(\) - S\.ordAt < 10 \* 60 \* 1000/.test(fL),
      "the tracker's address is asked of the database; only ORD's columns are kept, never cached; read at most every 10 minutes");
    assert.ok(/I\.pk\.sup \? OH\.packaging\(\{ today, weeks: OH\.WEEKS, sup: I\.pk\.sup, adds: I\.adds, orders: I\.pk\.orders, late: I\.pk\.late, used: I\.pk\.used \}\)/.test(fO) && /pk\.late = A\.late/.test(fI) && /pk\.used\.push\(\{ day, kind: lane === 'jars' \? 'jar' : l\.size, key: l\.strain, n: l\.counted \}\)/.test(fI) && /ORD\.arrivals\(S\.ord, today, pk\.tr\)/.test(fI) && /data-id="\$\{esc\(id\)\}"/.test(fO) && /'pk\|' \+ K\.kind/.test(fO) && /PC\.length/.test(fO),
      "the packaging rows: the supply tab, planned packing and the orders' parts; each unit type opens; what they can't tell is listed");
    assert.ok(/if \(!S\.supAt && !S\.supErr\) loadSupplies\(true\); if \(!S\.ordAt\) loadOrders\(\);/.test(html) && /S\.view === 'supplies' \|\| S\.view === 'onhand'\) render\(\);/.test(html) && /pipeline_admin_order_tracker_set/.test(fAO) && /data-ad-form="ord"/.test(fA) && /\$\{adSync\(\)\}\$\{adOrders\(\)\}/.test(html),
      "On hand reads the supply tab and the tracker; an admin pastes the tracker's address on the Admin page");
    assert.ok(/'late'/.test(fC) && /'overdue'/.test(fC) && /may already be counted there/.test(fC) && /counted as landing tomorrow/.test(fC) && /isn't set on the Admin page yet/.test(fC) && /the orders counted are from the copy read/.test(fC) && !/<select/.test(fA), "the can't-tell list says what isn't counted, and why; no plain select");
    console.log(`on hand packaging: ${PK.kinds.length} unit types from the supply tab's rows, ${A.items.length} parts on the way from ${new Set(A.items.map(x => x.inv)).size} orders (ocean ${tr.days('ocean')} days, every transport ${tr.all.days}); ${PK.cant.length} things it can't count are said`);
  }
  // Batch V2 forecast. A synthetic shared shift, repeated multi-line targets and one incoming order.
  {
    const source = html.split('/* ===== PACK FORECAST MODEL START =====')[1].split('/* ===== PACK FORECAST MODEL END ===== */')[0];
    const FC = new Function('PIPE', 'ACT', 'OH', '/*' + source + '; return PACK;')(PIPE, ACT, OH);
    const today = '2026-03-10', date = i => PIPE.addDays(today, i);
    const item = { type: 'prerolls', title: 'PREROLLS FOR MAR', notes: ['Alpha - 1G - 100\nAlpha - 5PK - 100'], lines: [] };
    const weeks = [{ days: [0, 1, 3].map(i => ({ date: date(i), items: [item] })) }];
    const labor = (offset, task, packaged) => ({ work_date: date(offset), task, hours: 5, people: 2, packaged });
    const tasks = [labor(-10, '5pk produced (rec)', 500), labor(-8, '1g pre-roll produced (rec)', 100),
      labor(-7, '1g pre-roll labeled (rec)', 999), labor(-6, '3.5g jar packed (void)', 888), labor(-5, 'break', 777)];
    const act = ACT.build(FC.schedule(weeks), tasks, [], today, BAT.statusKey);
    assert.equal(item.lines.length, 0, 'forecast reads a copy of the schedule, leaving edit targets alone');
    const sup = [['Preroll Papers - 5pk', 125], ['Preroll Jar - 5pk', 120], ['Preroll Lid - 5pk', 120],
      ['Alpha - 5pk - Preroll Label', 120], ['Preroll Papers - 1g', 160]].map(([name, total]) => ({ name, total }));
    const orders = [{ kind: '5pk', key: '', part: 'cones', day: date(1), n: 500 }];
    const input = { today, pk: { sup, orders, late: [] }, est: {}, rows: [], fl: { stock: [{ lab: 'pass', key: 'ALPHA', lb: 3 }] } };
    const m = FC.prepare(input, act), sim = FC.simulate(m);
    const p = m.byId.get('5pk|cones|'), lid = m.byId.get('5pk|lid5|');
    const day = (d, kind) => sim.days[d].work.find(w => w.j.kind === kind);
    assert.deepEqual([m.jobs.length, m.pace.crew, m.pace.perHead, m.pace.rates['5pk'].rate, m.pace.shifts], [2, 2, 5, 10, 2]);
    assert.deepEqual([day(0, '5pk').n, day(0, '1g').n, day(0, '5pk').blockers[0], sim.days[0].used], [25, 75, p, 10],
      'the other format uses time released by a shortage, with one crew budget');
    assert.equal(sim.series.get(lid)[0].end, 95, 'blocked demand spends no other components');
    assert.deepEqual(sim.left, [0, 0], 'a delivery before the next shift covers the rest, no repeated demand');
    const v = FC.amounts(sim.series.get(p)[1], true);
    assert.deepEqual([v.before, v.incoming, v.used, v.end].map(n => n * p.mult), [0, 500, 375, 125], 'pre-roll supply receipts appear in the same units as closing stock');
    const moved = FC.simulate(m, { part: p.id, replace: 0, date: date(2), qty: 250 });
    assert.deepEqual([moved.days[1].blocked, moved.days[2].budget, moved.days[3].work[0].n, moved.left[0]], [7.5, 0, 50, 25],
      'a moved delivery lands once, even on a day off, and cannot power an unscheduled shift');
    assert.equal(FC.simulate(m, { crew: 0 }).left[0], 100);
    assert.deepEqual(FC.simulate(m).left, sim.left, 'simulations never write back');
    const even = FC.simulate(m, { part: p.id, date: today, qty: 500 });
    assert.deepEqual(even.days[0].work.map(w => w.n), [50, 50], 'equal effort and deadline split the hours evenly');
    for (const run of [sim, moved, even]) {
      for (const d of run.days) assert.ok(d.used >= 0 && d.used + d.blocked <= d.budget + 1e-7);
      for (const series of run.series.values()) for (const row of series) for (const pre of [false, true]) {
        const a = FC.amounts(row, pre);
        assert.ok(a.end >= 0 && Math.abs(a.before + a.incoming - a.used - a.end) < 1e-7, 'every daily balance reconciles');
      }
    }
    const credited = ACT.build(FC.schedule(weeks), [...tasks, labor(-1, '5pk produced (rec)', 150)], [], today, BAT.statusKey);
    const staged = FC.prepare({ ...input, fl: { stock: [] }, rows: [{ src: 'distru', kind: '5pk', strain: 'Alpha', testing: true, lab_state: 'NOT_TESTED', qty: 100 }] }, credited);
    assert.deepEqual([staged.jobs[0].qty, staged.jobs[0].staged, FC.simulate(staged).left[0], FC.simulate(staged, { looseOnly: true }).left[0]], [70, 70, 0, 70],
      'untested records can cover inputs, while only recorded production reduces scheduled packaging');
    const noPace = FC.prepare(input, ACT.build(FC.schedule(weeks), [], [], today, BAT.statusKey));
    assert.deepEqual(FC.simulate(noPace).left, [100, 100], 'no labor history never invents production');
    const wait = FC.prepare({ ...input, fl: { turn: 2, stock: [{ key: 'ALPHA', lab: 'pend', lb: 2 }] } }, act);
    const flow = FC.simulate(wait).series.get(wait.byId.get('flower|ALPHA'));
    assert.ok(flow[2].incoming < 2 && Math.abs(flow[2].incoming - flow[1].pending) < 1e-7, 'flower consumed before release cannot return as cleared stock');
    const jarWeeks = [{ days: [1, 3].map(i => ({ date: date(i), items: [{ type: 'jars', title: 'Package to jars', lines: [{ strain: 'ALPHA', lbs: 1 }] }] })) }];
    const jars = ACT.build(jarWeeks, [labor(-8, '3.5g jar packed (rec)', 200)], [], today, BAT.statusKey);
    const arrival = FC.prepare({ ...input, fl: { stock: [], share: { A: 1 }, turn: 2, tests: { ALPHA: [date(1)] },
      trims: [{ site: 'A', end: date(1), lb: 2, moved: 0, strains: [{ key: 'ALPHA', lb: 2 }] }] } }, jars);
    const result = FC.simulate(arrival);
    assert.deepEqual([result.days[1].work[0].n, result.days[3].work[0].n, result.left[0]], [0, Math.round(ACT.JARS_PER_LB), 0],
      'a trim does not count as jar-ready until its projected lab release');
    assert.ok(html.includes('data-pf-tab="pack"') && html.includes("p.get('forecast') === '1'") && html.includes("pfLoad('refresh')"));
    console.log('Batch V2 packaging forecast: schedules, shared crew, conversions, scenarios, receipts and projected lab releases verified');
  }
}
console.log('pipeline-check: all checks passed');
