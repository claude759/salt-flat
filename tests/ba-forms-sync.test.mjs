// BA visit form sync (ba/docs/ba-forms-sync.mjs, the copy of the job on Gianni's Mac). Every response tab is read by its
// header row (2026-12-05, Gianni: "yes" to bringing in the reports from a copy of the form whose questions sit in another
// order), and a response that is in the sheets twice is kept once instead of failing its whole upsert batch (Gianni:
// "yes" to that fix). After two reviews of that change: only the form's own tabs and the listed hand-kept tabs are read;
// a changed question, a copy of the responses or a missing tab is named (exit 1), never skipped quietly; a run without
// the open form's sheet is refused, and so is a sheet whose locale isn't en_US; every time is read as Pacific wherever
// the Mac is; a typed day that isn't on the calendar falls back to the submission day; a row whose state answer or
// Timestamp is off is refused unless FORMS_SKIP_KEYS leaves it out; a store list that comes back short stops the run
// before anything is written; a week with no new response is named; a batch the database refuses is sent again a row at
// a time; and two problem runs in a row put a line per problem, newest first, on the 9 AM email's card.
// Pure parts only, with the real header rows and made-up answers; nothing here reads a sheet or a database.
//   node --test tests/ba-forms-sync.test.mjs
// The zone is set to another one first, as if the Mac were away: the job must read every time as Pacific anyway.
process.env.TZ = 'Asia/Tokyo';
const { default: test } = await import('node:test');
const { default: assert } = await import('node:assert/strict');
const { columnMap, planTabs, sources, settingsCheck, buildRows, uniqueRows, unmatchedCounts, parseVisitDate, realDay, stateOf,
  skipKeys, staleNote, registryShort, cardFor, nextRecord, badFlags, rowsFault, pgMessage, upsertAll, FIRST_SHEET, ZONE } =
  await import('../ba/docs/ba-forms-sync.mjs');

// The real header rows, word for word (read 2026-12-05): the first sheet's Form Responses 1 (H1; its NY RESPONSES tab is
// the same plus six spare columns) and the copy's Form Responses 1 (H2: the same questions in another order).
const H1 = ["Timestamp","Who’s reppin’ WIZARD TREES today?\nDrop your name","What retail location did you visit today?\nPlease list the store Name & City\n\nExample:\nGreen Door, SF","How long did you visit the shop today?\nPlease include the full date, start time, and end time of your visit so we can accurately track coverage and time spent in-store .\nExample:\nDate: Friday, May 10, 2025\nTime: 1:00 PM – 3:30 PM","What did you do during your visit to the shop?\nSelect all that apply.","Was there a promotion running during your visit?\nIf the retailer had a store-wide deal or a Wizard Trees-specific promo, please include those details below.\nIf no promotion was active, write “N/A.”\nThen, list the current shelf price for Wizard Trees during your visit (before any discounts).","Are there any Wizard Trees products on the shelf that are 60+ days past the package date?\nIf yes, please list the following details for each item:\nProduct Name + SKU + Strain\nPackage Date\nUnits in Stock\nExample:\nDark Matter 3.5g Jar – Package Date: 9/13/25, 28 units in stock","Brand Presence & In-Store Opportunities\nQuestion:\nDid you notice any challenges or opportunities to improve Wizard Trees’ visibility, placement, or customer education?","MANAGER ON DUTY *","Please upload a photo of the Wizard Trees shelf or display (if allowed).\nWe’d love to see how Wizard Trees is represented in-store so we can evaluate placement, presentation, and opportunities to enhance visibility.\nIf the retailer does not allow photos, please note that below instead.\nExample:\nPhoto uploaded – Yes ✅\nNotes – Store allows photos; added display image of Wizard Trees 3.5g section.\n—or—\nPhoto uploaded – No 🚫\nNotes – Store policy prohibits photography inside sales floor.","Which State do you rep?","What was the approximate number of customers that entered the store while you were there?\nThis helps us understand store traffic and overall opportunity during your visit."," Based on what you observed, budtender feedback, or POS insight, how many Wizard Trees units do you estimate were sold during your visit?  \nExample: Estimated 10 x3.5g & 5 x5pk prerolls","Was Wizard Trees fully stocked during your visit?  Which SKUs were missing or low? ","  Who did you connect with during this visit?  ","Did this visit create any opportunities or next steps for Wizard Trees?  \n\nSelect all that apply","Email Address"];
const HNY = [...H1, 'Column 1', 'Column 2', 'Column 3', 'Column 4', 'Column 5', 'Column 6'];
const H2 = ["Timestamp","Email Address","Which State do you rep?","Who’s reppin’ WIZARD TREES today?\nDrop your name","What retail location did you visit today?\nPlease list the store Name & City\n\nExample:\nGreen Door, SF","How long did you visit the shop today?\nPlease include the full date, start time, and end time of your visit so we can accurately track coverage and time spent in-store .\nExample:\nDate: Friday, May 10, 2025\nTime: 1:00 PM – 3:30 PM","What did you do during your visit to the shop?\nSelect all that apply.","Was there a promotion running during your visit?\nIf the retailer had a store-wide deal or a Wizard Trees-specific promo, please include those details below.\nIf no promotion was active, write “N/A.”\nThen, list the current shelf price for Wizard Trees during your visit (before any discounts).","What was the approximate number of customers that entered the store while you were there?\nThis helps us understand store traffic and overall opportunity during your visit.","  Who did you connect with during this visit?  ","Was Wizard Trees fully stocked during your visit?  Which SKUs were missing or low? ","Are there any Wizard Trees products on the shelf that are 60+ days past the package date?\nIf yes, please list the following details for each item:\nProduct Name + SKU + Strain\nPackage Date\nUnits in Stock\nExample:\nDark Matter 3.5g Jar – Package Date: 9/13/25, 28 units in stock"," Based on what you observed, budtender feedback, or POS insight, how many Wizard Trees units do you estimate were sold during your visit?  \nExample: Estimated 10 x3.5g & 5 x5pk prerolls","Brand Presence & In-Store Opportunities\nQuestion:\nDid you notice any challenges or opportunities to improve Wizard Trees’ visibility, placement, or customer education?","Did this visit create any opportunities or next steps for Wizard Trees?  \n\nSelect all that apply","MANAGER ON DUTY *","Please upload a photo of the Wizard Trees shelf or display (if allowed).\nWe’d love to see how Wizard Trees is represented in-store so we can evaluate placement, presentation, and opportunities to enhance visibility.\nIf the retailer does not allow photos, please note that below instead.\nExample:\nPhoto uploaded – Yes ✅\nNotes – Store allows photos; added display image of Wizard Trees 3.5g section.\n—or—\nPhoto uploaded – No 🚫\nNotes – Store policy prohibits photography inside sales floor."];
const FIXED = { ts: 0, rep: 1, store: 2, when: 3, activities: 4, promo: 5, aged: 6, presence: 7, manager: 8, photos: 9, state: 10, traffic: 11, units: 12, stock: 13, connected: 14, next: 15, email: 16 };
const C1 = columnMap(H1).C, C2 = columnMap(H2).C;
const ANSWERS = { ts: '11/30/2026 8:46:23', rep: 'Rep A', store: 'Some Store, Santa Rosa', when: 'Sunday, November 29, 2026 1:00 PM', activities: 'Budtender education',
  promo: 'N/A', aged: 'No', presence: 'Good', manager: 'Pat', photos: 'https://example.invalid/p', state: 'California', traffic: '20', units: '3 x 3.5g',
  stock: 'Fully stocked', connected: 'Buyer', next: 'Reorder', email: 'rep@example.invalid' };
const rowFor = (C, a = ANSWERS) => { const r = []; for (const [k, i] of Object.entries(C)) r[i] = a[k]; return r; };
const one = (raw, skip) => buildRows(raw, [], new Map(), skip);

test('the first sheet maps to the columns the job always read, and its NY tab maps the same', () => {
  assert.deepEqual(columnMap(H1), { C: FIXED, problems: [] });
  assert.deepEqual(columnMap(HNY).C, FIXED);
});

test('the copy of the form maps every answer to its own question', () => {
  assert.deepEqual(columnMap(H2).problems, []);
  for (const k of Object.keys(FIXED)) assert.equal(H2[C2[k]], H1[C1[k]], k);
  assert.deepEqual([C2.ts, C2.email, C2.state, C2.rep, C2.store, C2.photos], [0, 1, 2, 3, 4, 16]);
});

test('a tab missing a question, or with one twice, or that is not the form, does not map', () => {
  assert.ok(columnMap(H1.filter((_, i) => i !== 2)).problems.includes('store missing'));
  assert.ok(columnMap([...H2, H2[15]]).problems.includes('manager in 2 columns'));
  assert.equal(columnMap(['Store', 'Total', 'Rep']).C, null);
  assert.equal(columnMap(undefined).C, null);
});

test('only the form\'s own tabs and the listed hand-kept tabs are read', () => {
  const s1 = planTabs([{ title: 'NY RESPONSES', type: 'GRID', header: HNY }, { title: 'Form Responses 1', type: 'GRID', header: H1 }], ['NY RESPONSES']);
  assert.deepEqual(s1.problems, []);
  assert.deepEqual(s1.read.map((t) => [t.title, t.manual]), [['NY RESPONSES', true], ['Form Responses 1', false]]);
  const s2 = planTabs([{ title: 'Form Responses 1', type: 'GRID', header: H2 }], []);
  assert.deepEqual([s2.read.length, s2.problems], [1, []]);
  assert.equal(planTabs([{ title: 'Form Responses 2', header: H2 }]).read.length, 1);   // a form linked again
});

test('a copy of the responses is left out and named; a summary or a chart is left alone', () => {
  const p = planTabs([
    { title: 'Form Responses 1', type: 'GRID', header: H2 },
    { title: 'Copy of Form Responses 1', type: 'GRID', header: H2 },
    { title: 'Summary', type: 'GRID', header: ['Rep', 'Visits'] },
    { title: 'Chart1', type: 'OBJECT' },
    { title: 'Scratch', type: 'GRID', error: 'Unable to parse range' },
  ], []);
  assert.deepEqual(p.read.map((t) => t.title), ['Form Responses 1']);
  assert.equal(p.problems.length, 1);
  assert.match(p.problems[0], /"Copy of Form Responses 1" has the form's questions but isn't a tab the sync reads/);
});

test('a changed question on a form tab is named, never skipped quietly, and so is a missing tab', () => {
  const reworded = H2.map((h) => (h === 'Which State do you rep?' ? 'What state do you rep?' : h));
  const a = planTabs([{ title: 'Form Responses 1', header: reworded }]);
  assert.deepEqual([a.read.length, a.problems], [0, ['the form\'s questions changed in "Form Responses 1" (state missing), so it wasn\'t read']]);
  const readded = planTabs([{ title: 'Form Responses 1', header: [...H2, 'MANAGER ON DUTY *'] }]);
  assert.match(readded.problems[0], /manager in 2 columns/);
  const unreadable = planTabs([{ title: 'Form Responses 1', error: 'boom' }]);
  assert.deepEqual(unreadable.problems, ['couldn\'t read "Form Responses 1" (boom)']);
  assert.deepEqual(planTabs([{ title: 'Sheet1', header: ['a'] }]).problems, ['it has no "Form Responses" tab']);
  // a hand-kept tab that is gone, and a sheet left with only its hand-kept tab
  assert.deepEqual(planTabs([{ title: 'Form Responses 1', header: H1 }], ['NY RESPONSES']).problems, ['it has no "NY RESPONSES" tab any more']);
  const nyOnly = planTabs([{ title: 'NY RESPONSES', header: HNY }], ['NY RESPONSES']);
  assert.deepEqual([nyOnly.read.length, nyOnly.problems], [1, ['it has no "Form Responses" tab']]);
});

test('a run without the open form\'s sheet is refused', () => {
  assert.throws(() => sources({}), /FORMS_SHEET_ID_2 isn't set/);
  assert.throws(() => sources({ FORMS_SHEET_ID_2: 'x' }), /FORMS_SHEET_2_AS is required/);
  const s = sources({ FORMS_SHEET_ID_2: 'x', FORMS_SHEET_2_AS: 'someone@example.invalid' });
  assert.deepEqual(s.map((x) => [x.label, x.id, x.as, x.manual]), [['sheet 1', FIRST_SHEET, null, ['NY RESPONSES']], ['sheet 2', 'x', 'someone@example.invalid', []]]);
});

test('a sheet whose locale could read dates day first is not read; one in another time zone is named', () => {
  assert.deepEqual(settingsCheck({ locale: 'en_US', timeZone: 'America/Los_Angeles' }), {});
  assert.deepEqual(settingsCheck({}), {});
  assert.match(settingsCheck({ locale: 'en_GB', timeZone: 'America/Los_Angeles' }).stop, /locale is en_GB rather than en_US/);
  assert.match(settingsCheck({ locale: 'en_US', timeZone: 'America/New_York' }).problem, /time zone is America\/New_York, but its times are read as Pacific/);
});

test('every time is read as Pacific, wherever the Mac is', () => {
  assert.equal(process.env.TZ, ZONE);
  const at = (ts) => one([{ tab: 'Form Responses 1', row: rowFor(C2, { ...ANSWERS, ts }), C: C2 }]).rows[0].submitted_at;
  assert.equal(at('11/21/2026 11:00:00'), '2026-11-21T19:00:00.000Z');
  assert.equal(at('7/4/2026 9:30:00'), '2026-07-04T16:30:00.000Z');
  assert.equal(at('12/2/2026 0:45:12'), '2026-12-02T08:45:12.000Z');
});

test('a row reads the same through either layout', () => {
  const a = one([{ tab: 'Form Responses 1', row: rowFor(C1), C: C1 }]).rows[0];
  const b = one([{ tab: 'Form Responses 1', row: rowFor(C2), C: C2 }]).rows[0];
  assert.deepEqual(a, b);
  assert.equal(a.source_key, '11/30/2026 8:46:23|Rep A|Some Store, Santa Rosa');
  assert.deepEqual([a.state, a.visit_date, a.rep_email, a.photos], ['CA', '2026-11-29', 'rep@example.invalid', 'https://example.invalid/p']);
});

test('a row pasted in the other form\'s column order is refused and named, not read as a visit', () => {
  const out = one([{ sheet: 'sheet 1', tab: 'NY RESPONSES', line: 600, row: rowFor(C2), C: columnMap(HNY).C }]);
  assert.equal(out.rows.length, 0);
  assert.deepEqual(out.refused, ['sheet 1 NY RESPONSES row 600: its state answer isn\'t California or New York (a row pasted in another column order?), so it wasn\'t read']);
});

test('the state answer decides the state, and a blank one goes by the tab', () => {
  assert.deepEqual(['California', 'New York', ' new york '].map((s) => stateOf(s, 'Form Responses 1')), ['CA', 'NY', 'NY']);
  assert.deepEqual([stateOf('', 'NY RESPONSES'), stateOf('', 'Form Responses 1')], ['NY', 'CA']);
  assert.deepEqual([stateOf('Florida'), stateOf('rep@example.invalid'), stateOf('Fully stocked')], [null, null, null]);
});

test('a row whose Timestamp reads another way is refused, so it never comes in again under a new key', () => {
  for (const ts of ['2026-11-30 08:46:23', '11/30/2026 8:46', 'Nov 30, 2026 8:46:23 AM', '30/11/2026 8:46:23', '13/1/2026 8:46:23',
    '11/30/2026 08:46:23', '011/30/2026 8:46:23', '11/30/2026 24:00:00', '11/30/2026 8:60:00']) {
    const out = one([{ sheet: 'sheet 2', tab: 'Form Responses 1', line: 9, row: rowFor(C2, { ...ANSWERS, ts }), C: C2 }]);
    assert.deepEqual([out.rows.length, out.refused.length], [0, 1], ts);
  }
  for (const ts of ['1/2/2026 0:00:00', '12/31/2026 23:59:59', '11/30/2026 18:46:23']) assert.equal(one([{ tab: 'Form Responses 1', row: rowFor(C2, { ...ANSWERS, ts }), C: C2 }]).rows.length, 1, ts);
});

test('a typed day that is not on the calendar falls back to the submission day', () => {
  assert.deepEqual(['2026-11-30', '2026-11-31', '2026-13-01', '2027-02-29', '2028-02-29', '2026-1-5'].map(realDay), [true, false, false, false, true, false]);
  assert.equal(parseVisitDate('11/31/26', '11/30/2026 8:46:23'), '2026-11-30');
  assert.equal(parseVisitDate('Monday November 31, 2026', '11/30/2026 8:46:23'), '2026-11-30');
  assert.equal(parseVisitDate('13/11/2026', '11/30/2026 8:46:23'), '2026-11-30');
  assert.equal(parseVisitDate('2/30/2027', '3/1/2027 10:00:00'), '2027-03-01');
  assert.equal(parseVisitDate('12-2pm', '11/31/2026 9:00:00'), null);
  // what it read before, it still reads
  assert.equal(parseVisitDate('Sunday, November 29, 2026 1:00 PM', '11/30/2026 8:46:23'), '2026-11-29');
  assert.equal(parseVisitDate('3/11/26 2-4pm', '3/12/2026 9:00:00'), '2026-03-11');
  assert.equal(parseVisitDate('12-2pm', '11/30/2026 8:46:23'), '2026-11-30');
  assert.equal(parseVisitDate('7/23/2925', '7/24/2026 9:00:00'), '2026-07-24');
});

test('a response in the sheets twice is kept once, the last copy read wins, and where it sits is listed', () => {
  const r = (key, v) => ({ source_key: key, v, raw: { tab: 't', when: '' } });
  const out = uniqueRows([r('k1', 1), r('k2', 1), r('k1', 1), r('k3', 1), r('k3', 2)], ['A row 2', 'A row 3', 'B row 9', 'A row 4', 'B row 5']);
  assert.deepEqual(out.rows.map((x) => [x.source_key, x.v]), [['k1', 1], ['k2', 1], ['k3', 2]]);
  assert.deepEqual(out.rowWhere, ['B row 9', 'A row 3', 'B row 5']);
  assert.deepEqual(out.repeated, [{ key: 'k1', at: ['A row 2', 'B row 9'], same: true }, { key: 'k3', at: ['A row 4', 'B row 5'], same: false }]);
  assert.equal(new Set(out.rows.map((x) => x.source_key)).size, out.rows.length);
});

test('keys listed to leave out are left out before any check, and the rest are read', () => {
  const key = '1/2/2026 3:04:05|Rep A|Z';
  const listed = rowFor(C2, { ...ANSWERS, ts: '1/2/2026 3:04:05', store: 'Z', state: 'Test' });   // its state answer alone would refuse it
  const out = one([{ sheet: 'sheet 2', tab: 'Form Responses 1', line: 2, row: listed, C: C2 }, { sheet: 'sheet 2', tab: 'Form Responses 1', line: 3, row: rowFor(C2), C: C2 }], new Set([key]));
  assert.deepEqual([out.skipped, out.refused, out.rows.map((x) => x.source_key)], [[key], [], ['11/30/2026 8:46:23|Rep A|Some Store, Santa Rosa']]);
  assert.deepEqual(skipKeys({}), new Set());
  assert.deepEqual(skipKeys({ FORMS_SKIP_KEYS: `["${key}"]` }), new Set([key]));
  assert.throws(() => skipKeys({ FORMS_SKIP_KEYS: '["unclosed' }), /JSON list/);
  assert.throws(() => skipKeys({ FORMS_SKIP_KEYS: '{"a":1}' }), /JSON list/);
});

test('the unmatched-store list counts each response once', () => {
  const r = (key, store) => ({ source_key: key, store_raw: store, state: 'NY', dispensary_id: null, raw: { tab: 't' } });
  const u = uniqueRows([r('k1', 'Shop'), r('k1', 'Shop'), r('k2', 'Shop')]);
  assert.deepEqual([...unmatchedCounts(u.rows)], [['Shop|NY', 2]]);
});

test('a week with no new response on the form\'s own tabs is named', () => {
  const now = Date.parse('2026-12-05T21:10:00Z');
  const r = (ts, manual = false) => ({ manual, row: rowFor(C2, { ...ANSWERS, ts }), C: C2 });
  assert.equal(staleNote([r('12/4/2026 18:59:00')], now), null);
  assert.equal(staleNote([r('11/28/2026 14:00:00')], now), null);                       // 6 days 23 hours: a quiet week
  assert.match(staleNote([r('11/27/2026 9:30:00')], now), /^no new visit report since 11\/27\/2026: if the BAs are still visiting stores/);
  assert.match(staleNote([r('11/27/2026 9:30:00'), r('12/5/2026 9:00:00', true)], now), /since 11\/27\/2026/);   // a hand-kept row doesn't hide it
  assert.equal(staleNote([r('11/27/2026 9:30:00'), r('12/1/2026 10:00:00')], now), null);
  assert.equal(staleNote([r('not a time')], now), null);
});

test('a store list cut short stops the run before anything is written', () => {
  const st = (state, n) => Array.from({ length: n }, (_, i) => ({ id: `${state}${i}`, state }));
  assert.equal(registryShort([...st('CA', 434), ...st('NY', 384), ...st('FL', 19)]), null);
  assert.match(registryShort([]), /\(0 in CA, 0 in NY\), so nothing was written/);
  assert.match(registryShort([...st('CA', 434), ...st('FL', 19)]), /\(0 in NY\)/);
  assert.match(registryShort([...st('CA', 120), ...st('NY', 384)]), /\(120 in CA\)/);
});

test('an option the job doesn\'t know stops it before anything is read or written', () => {
  assert.deepEqual([badFlags([]), badFlags(['--dry-run']), badFlags(['--report'])], [[], [], []]);
  assert.deepEqual(badFlags(['--dryrun', '-n', '--dry-run=true', '--report']), ['--dryrun', '-n', '--dry-run=true']);
});

test('a batch the database refuses for one row\'s data is sent again a row at a time, and that row is named', async () => {
  const fault = (code, message) => Object.assign(new Error('Supabase /rest/v1/ba_activity → 400'), { body: JSON.stringify({ code, message }) });
  assert.deepEqual([fault('21000', 'x'), fault('22008', 'x'), fault('23505', 'x'), fault('42501', 'x'), new Error('Supabase sign-in: fetch failed (ENOTFOUND)')].map(rowsFault),
    [true, true, true, false, false]);
  assert.equal(pgMessage(fault('22008', 'date/time field value out of range: "2026-11-31"')), 'date/time field value out of range: "2026-11-31"');
  const sent = [], problems = [], done = [];
  const send = async (b) => { if (b.some((r) => r.bad)) throw fault('22008', 'date/time field value out of range: "2026-11-31"'); sent.push(...b.map((r) => r.k)); };
  await upsertAll([{ k: 1 }, { k: 2, bad: true }, { k: 3 }], ['row 2', 'row 3', 'row 4'], send, (p) => problems.push(p), (n) => done.push(n));
  assert.deepEqual([sent, problems, done], [[1, 3], ['the database refused row 3 (date/time field value out of range: "2026-11-31")'], [3]]);
  const big = Array.from({ length: 450 }, (_, k) => ({ k }));
  const sizes = [];
  await upsertAll(big, [], async (b) => { sizes.push(b.length); }, () => {});
  assert.deepEqual(sizes, [200, 200, 50]);
  await assert.rejects(upsertAll([{ k: 1 }], ['row 2'], async () => { throw fault('42501', 'permission denied'); }, () => {}), /→ 400/);
});

test('the 9 AM card shows each problem on its own line, newest first, once two runs in a row had one', () => {
  const t1 = '2026-12-03T15:10:00.000Z', t2 = '2026-12-03T21:10:00.000Z', t3 = '2026-12-05T15:10:00.000Z', t4 = '2026-12-05T21:10:00.000Z';
  const r1 = nextRecord({}, ['A'], t1);
  assert.deepEqual([r1.status.ok, r1.status.fails_in_a_row, r1.card.lines], [false, 1, []]);
  const r2 = nextRecord(r1.status, ['A'], t2);
  assert.deepEqual(r2.card.lines.map((l) => l.text), ['Since Thu, 12/3: A']);
  assert.deepEqual([r2.card.lines[0].tone, r2.card.lines[0].urgent, r2.card.lines[0].private], ['warn', true, true]);
  const r3 = nextRecord(r2.status, ['A', 'B'], t3);
  assert.deepEqual(r3.card.lines.map((l) => l.text), ['Since Sat, 12/5: B', 'Since Thu, 12/3: A']);
  assert.match(r3.card.note, /each of its last 3 runs\. Log: \/tmp\/ba-forms\.log$/);
  const r4 = nextRecord(r3.status, [], t4);
  assert.deepEqual([r4.status.ok, r4.status.fails_in_a_row, r4.status.since], [true, 0, {}]);
  assert.deepEqual(r4.card, cardFor([], 0, t4));
  assert.deepEqual(cardFor([], 0, t4), { producer: 'ba-forms', title: 'BA visit forms', at: t4, lines: [] });
  // a record that can't be used starts the count again
  for (const prev of [null, 'x', 5, [], { fails_in_a_row: 'x', since: 'x' }, { since: { A: 'not a day' } }]) {
    const r = nextRecord(prev, ['A'], t1);
    assert.deepEqual([r.status.fails_in_a_row, r.status.since.A], [1, t1]);
  }
  // past five lines, the rest are counted
  const many = nextRecord({ fails_in_a_row: 1 }, ['1', '2', '3', '4', '5', '6', '7'], t1).card;
  assert.deepEqual([many.lines.length, many.more], [5, 2]);
  assert.ok(nextRecord({ fails_in_a_row: 1 }, ['x'.repeat(400)], t1).card.lines.every((l) => l.text.length <= 260));
});
