// BA Field app (ba/index.html): prospects and the store profile's clickable activity (Amanda 2026-12-29). The model is
// sliced out of the page into a vm with the task model it uses; the rest reads the page and supabase/ba-prospects.sql,
// ba-store-orders.sql as text. Synthetic rows only; nothing here reads or writes a database.
//   node --test tests/ba-prospects.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const html = read('ba/index.html'), sql = read('supabase/ba-prospects.sql'), ordersSql = read('supabase/ba-store-orders.sql');
const between = (start, end) => { const a = html.indexOf(start), b = html.indexOf(end, a); assert.ok(a >= 0 && b > a, start); return html.slice(a, b); };
const s = { Set, Map, Date, String, Number, Array, Math };
vm.createContext(s);
vm.runInContext(between('const SCHED_ALIASES=', 'const SCHED_COLORS='), s);
vm.runInContext(between('const SCHED_PAD=', '/* ── end STORE PLAN MODEL ── */'), s);
const get = name => vm.runInContext(name, s), plain = x => JSON.parse(JSON.stringify(x));

const TODAY = '2026-12-30';
const task = (o) => ({ dbId: 't' + Math.random(), iso: TODAY, account: 'Green Corner', kind: 'followup', title: '', doneAt: null, doneHow: null, doneNote: '', canon: 'Jesse', time: null, createdAt: '2026-12-01T18:00:00Z', ...o });
const P = (o) => ({ id: 'p1', name: 'Green Corner', dispensary_id: null, stage: 'contacted', touches: [], visits: [], ...o });
const rows = (prospects, tasks = [], extra = {}) => plain(get('prRows')({ prospects, tasks, todayIso: TODAY, localDay: ts => String(ts).slice(0, 10), stores: [], ...extra }));

test('the next follow-up is the account\'s earliest open task, by its name or its store', () => {
  const [r] = rows([P({ dispensary_id: 'd1', name: 'Green Corner DTLA' })], [
    task({ dbId: 'late', iso: '2027-01-09', account: 'green corner dtla ' }),
    task({ dbId: 'soon', iso: '2027-01-04', account: 'Green Corner', title: 'Call Sam' }),
    task({ dbId: 'done', iso: '2026-12-20', account: 'Green Corner DTLA', doneAt: '2026-12-20T20:00:00Z', doneHow: 'marked' }),
    task({ dbId: 'so', iso: '2026-12-31', account: 'Green Corner DTLA', kind: 'delivery' }),
    task({ dbId: 'other', iso: '2026-12-31', account: 'Some Other Store' })],
  { taskStore: v => (/^green corner$/i.test(v.account) ? 'd1' : null) });
  assert.equal(r.next.dbId, 'soon'); assert.equal(r.overdue, false);
  assert.deepEqual(r.tasks.map(t => t.dbId), ['soon', 'late']);
});

test('a follow-up past its day is overdue; a visit whose day just passed is not one to chase', () => {
  assert.equal(rows([P()], [task({ iso: '2026-12-28' })])[0].overdue, true);
  const [v] = rows([P()], [task({ iso: '2026-12-29', kind: 'visit' })]);
  assert.equal(v.next, null); assert.equal(v.overdue, false); assert.equal(v.tasks.length, 1);
});

test('last outreach: what was logged, the store\'s visits and follow-ups marked done elsewhere, newest first', () => {
  const [r] = rows([P({ dispensary_id: 'd1',
    touches: [{ id: 'a', d: '2026-12-22', how: 'visit', who: 'Jesse Rosales', note: 'Met the buyer', closed: ['t-closed'], mine: true }, { id: 'b', d: '2026-12-10', how: 'email', who: 'Amanda M' }],
    visits: [{ d: '2026-12-22', who: 'Jesse Rosales', kinds: 'Store visit' }, { d: '2026-12-15', who: 'Cesar A', kinds: 'Lead' }] })], [
    task({ dbId: 't-closed', doneAt: '2026-12-22T20:00:00Z', doneHow: 'marked', doneNote: 'Met the buyer' }),        // closed by the first: shown once
    task({ dbId: 't-own', iso: '2026-12-20', doneAt: '2026-12-27T20:00:00Z', doneHow: 'marked', title: 'Call Sam', doneNote: 'Wants samples' }),
    task({ dbId: 't-visit', kind: 'visit', iso: '2026-12-15', doneAt: '2026-12-15T20:00:00Z', doneHow: 'marked' })]);  // a store's visits already come with it
  assert.deepEqual(r.history.map(h => [h.d, h.what]), [['2026-12-27', 'Follow-up'], ['2026-12-22', 'Visit'], ['2026-12-15', 'Lead'], ['2026-12-10', 'Email']]);
  assert.equal(r.history[0].note, 'Call Sam\nWants samples'); assert.equal(r.history[0].id, undefined);   // not one to remove here
  assert.equal(r.last.d, '2026-12-27'); assert.equal(r.daysSince, 3);
  const [n] = rows([P()], [task({ kind: 'visit', iso: '2026-12-15', doneAt: '2026-12-16T20:00:00Z', doneHow: 'marked' })]);
  assert.deepEqual(n.history.map(h => [h.d, h.what]), [['2026-12-15', 'Visit']]);                          // not in the store list: its tasks are all there is
  assert.equal(rows([P()])[0].daysSince, null);
});

test('needs attention: overdue, then none set, then the next by day; on hold, won and lost after', () => {
  const list = [P({ id: 'won', name: 'Won', stage: 'won' }), P({ id: 'hold', name: 'Hold', stage: 'hold' }), P({ id: 'later', name: 'Later' }), P({ id: 'soon', name: 'Soon' }),
    P({ id: 'none', name: 'None' }), P({ id: 'late', name: 'Late' })];
  const r = get('prRows')({ prospects: list, todayIso: TODAY, tasks: [task({ account: 'Later', iso: '2027-01-20' }), task({ account: 'Soon', iso: '2027-01-02' }), task({ account: 'Late', iso: '2026-12-01' })] });
  const f = o => plain(get('prFilter')(r, o)).map(x => x.id);
  assert.deepEqual(f({ stage: 'all' }), ['late', 'none', 'soon', 'later', 'hold', 'won']);
  assert.deepEqual(f({ stage: 'open' }), ['late', 'none', 'soon', 'later', 'hold']);
  assert.deepEqual(f({ stage: 'hold' }), ['hold']);
  assert.deepEqual(f({ stage: 'open', sort: 'next' }).slice(0, 3), ['late', 'soon', 'later']);
  assert.deepEqual(f({ stage: 'all', q: 'LAT' }), ['late', 'later']);
});

test('filters by person, nobody and words in the contact or notes', () => {
  const r = get('prRows')({ prospects: [P({ id: 'a', owner: 'Jesse' }), P({ id: 'b', name: 'B', notes: 'ask for Sam' }), P({ id: 'c', name: 'C', owner: 'Cesar', contact: 'sam@x' })], tasks: [], todayIso: TODAY });
  const f = o => plain(get('prFilter')(r, { stage: 'all', sort: 'name', ...o })).map(x => x.id);
  assert.deepEqual(f({ person: 'Jesse' }), ['a']); assert.deepEqual(f({ person: '~none' }), ['b']); assert.deepEqual(f({ q: 'sam' }), ['b', 'c']);
});

test('an EDU and a PAD are told apart as the store counts tell them', () => {
  const edu = get('spIsEdu'), pad = get('spIsPad');
  assert.ok(edu('Education talk') && edu('EDU') && edu('Staff training') && !edu('Store visit') && !edu('Reduced price'));
  assert.ok(pad('Demo / PAD') && pad('PADs') && pad('Demo') && !pad('Store visit') && !pad('iPad drop'));
});

test('the page and the database know the same stages and ways to reach out', () => {
  const list = (re) => re.exec(sql)[1].match(/'([a-z]+)'/g).map(x => x.slice(1, -1)).sort();
  assert.deepEqual(plain(get('PR_STAGES')).map(x => x.k).sort(), list(/stage\s+text[^\n]*check \(stage in \(([^)]*)\)/));
  assert.deepEqual(plain(get('PR_HOW')).map(x => x.k).sort(), list(/how\s+text not null check \(how in \(([^)]*)\)/));
});

test('prospects and orders stay behind the sign-in, and only the functions write', () => {
  for (const [f, t] of [[sql, 'prospects'], [sql, 'prospect_touches'], [ordersSql, 'store_orders']]) {
    assert.match(f, new RegExp(`alter table public\\.${t} enable row level security`));
    assert.ok(!new RegExp(`create policy \\w+ on public\\.${t} for (all|insert|update|delete)`).test(f), t);
    assert.ok(!new RegExp(`grant [^;]* on (table )?public\\.${t} to [^;]*anon`).test(f), t);
  }
  for (const fn of ['prospect_board(text)', 'prospect_save(jsonb)', 'prospect_log(jsonb)', 'prospect_touch_remove(uuid, boolean)', 'prospect_remove(uuid, boolean)'])
    assert.ok(sql.includes(`revoke all on function public.${fn} from public, anon`), fn);
  assert.match(ordersSql, /create policy \w+ on public\.store_orders for select to authenticated\s+using \([^;]*is_universal_admin\(\)/);
});

test('the profile\'s activity opens its details, and every list on these screens can be typed into', () => {
  for (const x of ['data-spact', 'storeVisitsSheet(', 'storeOrdersSheet(', "rpc('store_visits'", "from('store_orders')", "rpc('prospect_board'"]) assert.ok(html.includes(x), x);
  const pr = between('/* ── Prospects (the Schedule', 'function schedRender(m){');
  const sel = pr.match(/<select[^>]*>/g); assert.ok(sel.length >= 8);
  for (const x of sel) assert.match(x, /data-searchable/);
});
