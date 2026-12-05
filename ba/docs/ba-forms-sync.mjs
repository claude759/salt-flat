#!/usr/bin/env node
// Sync the BA retailer visit form's response sheets into public.ba_activity.
//
// Why a sync (not a live read): the sheets are org-restricted, so browsers can't read them —
// and the app needs to ask questions the sheets can't answer ("which scheduled visits have
// NO response?"). One row per submission, idempotent on (source, source_key).
//
// Two response sheets (2026-12-05). The first form's sheet, "WIZARD TREES RETAILER VISIT FORM (Responses)",
// stopped growing when that form filled its 10 GB photo limit on 11/25/2026. A copy of the form, made 11/28/2026,
// writes to a sheet of its own, with the same questions in another order. So every tab is read by its header row,
// never by column position, and the second sheet's id and the Workspace account it is read as live in .env
// (FORMS_SHEET_ID_2, FORMS_SHEET_2_AS), never in this file.
//
// Store resolution goes through the CENTRAL REGISTRY (dispensaries: name / sales_key is
// deliberately skipped — it's many-to-one per billing account / pistil_name / aliases),
// so a response lands on the same store the schedule and Pistil use. Unresolved rows are
// kept with dispensary_id NULL and reported — the fix is an alias on the registry row,
// never a guess here.
//
// A run that hits a problem (a sheet it can't read, a form tab whose questions changed, a copy of the responses it
// doesn't read, a row it can't place, a row the database refuses, a week with no new response) prints a ✗ line for it,
// still syncs everything else, and ends with exit code 1. A store list that comes back short stops the run before
// anything is written. Each real run writes last-run.json beside this file and a card for the 9 AM email
// (~/ar-automation/cards/ba-forms.json): once two runs in a row have had a problem, the card has a line per problem,
// newest first, and a card that stops being rewritten shows there as "not updated" (2026-12-05: the 21000 failure ran
// unseen for 8 days). Going back to an older copy of this job that writes no card: delete the card as well.
//
//   node sync.mjs            # sync
//   node sync.mjs --dry-run  # parse + match, write nothing
//   node sync.mjs --report   # print unmatched store strings and exit
import { readFileSync, writeFileSync, renameSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

// The sheets keep Pacific wall-clock Timestamps (both are set to America/Los_Angeles, and every submitted_at already in
// ba_activity was worked out that way), and this Mac, a laptop, sets its own time zone from where it is. So every time is
// read as Pacific wherever the Mac is, and readSource names a sheet whose own zone isn't Pacific.
export const ZONE = 'America/Los_Angeles';
process.env.TZ = ZONE;

export const FIRST_SHEET = '1NfQxErlPypzZhJD2m3-VDVfBTUnf5ACGbFGhBSRT2u8';
const SA_KEY = process.env.GOOGLE_SA_KEY || '/Users/giannilane/bookkeeping-automation/secrets/gmail-sa.json';
const SB_URL = process.env.SUPABASE_URL || 'https://dhiqhgtmelxwelyoowle.supabase.co';
const SB_ANON = process.env.SUPABASE_ANON_KEY || 'sb_publishable_FtScmtn1C0tE1bwUsavJFg_koiVEu14';
const STATUS_FILE = join(dirname(fileURLToPath(import.meta.url)), 'last-run.json');
const CARD_FILE = join(homedir(), 'ar-automation', 'cards', 'ba-forms.json');
const FLAGS = ['--dry-run', '--report'];
const has = (f) => process.argv.includes(f);
const log = (...a) => console.log(new Date().toISOString(), ...a);
// Anything else on the command line (a typo such as --dryrun) would do a real run that writes the table, so it stops
// the job before anything is read.
export const badFlags = (args) => (args || []).filter((a) => !FLAGS.includes(a));

/* ── sheets ────────────────────────────────────────────────────────────── */
// Each answer's column is found by its question, so a copy of the form with its questions in another order still
// lands right. A tab maps only when every question is in its header row exactly once.
export const QUESTIONS = {
  ts: /^timestamp$/i,
  rep: /^who.s reppin/i,
  store: /^what retail location did you visit/i,
  when: /^how long did you visit the shop/i,
  activities: /^what did you do during your visit/i,
  promo: /^was there a promotion running/i,
  aged: /60\+ days past the package date/i,
  presence: /^brand presence/i,
  manager: /^manager on duty/i,
  photos: /^please upload a photo/i,
  state: /^which state do you rep/i,
  traffic: /approximate number of customers/i,
  units: /how many wizard trees units do you estimate/i,
  stock: /^was wizard trees fully stocked/i,
  connected: /^who did you connect with/i,
  next: /^did this visit create any opportunities/i,
  email: /^email address$/i,
};
export function columnMap(header) {
  const C = {}, problems = [];
  for (const [k, re] of Object.entries(QUESTIONS)) {
    const at = [];
    (header || []).forEach((h, i) => { if (re.test(String(h ?? '').trim())) at.push(i); });
    if (at.length === 1) C[k] = at[0];
    else problems.push(`${k} ${at.length ? `in ${at.length} columns` : 'missing'}`);
  }
  return problems.length ? { C: null, problems } : { C, problems };
}

// The first sheet is shared with the service account itself. The second (the copy's) is read as a Workspace account
// that can open it (FORMS_SHEET_2_AS), through the service account's read-only Drive delegation. The first form is
// closed, so a run without the second sheet would read nothing new and still look healthy: it is refused.
// `manual` lists the tabs someone keeps by hand beside the form's own (the first sheet's NY RESPONSES).
export function sources(env = process.env) {
  if (!env.FORMS_SHEET_ID_2) throw new Error("FORMS_SHEET_ID_2 isn't set in .env, so the open form's responses wouldn't be read");
  if (!env.FORMS_SHEET_2_AS) throw new Error('FORMS_SHEET_2_AS is required with FORMS_SHEET_ID_2');
  return [
    { label: 'sheet 1', id: env.FORMS_SHEET_ID || FIRST_SHEET, as: null, manual: ['NY RESPONSES'] },
    { label: 'sheet 2', id: env.FORMS_SHEET_ID_2, as: env.FORMS_SHEET_2_AS, manual: [] },
  ];
}

// Which tabs to read. Only the form's own tabs ("Form Responses 1", or "Form Responses 2" once a form is linked again)
// and the hand-kept tabs listed in sources(). Another tab with every question (a "Copy of Form Responses 1", a renamed
// or hidden copy) is left out and named, because a copy read along would let a stale answer win or add a visit twice.
// A form tab whose questions changed is named too, never skipped quietly, and so is a sheet with no form tab or without
// a hand-kept tab it should have. Other tabs (a summary, a pivot, a chart) are left alone.
// Pure: tabs are [{ title, type, header, error }].
const FORM_TAB = /^Form Responses \d+$/;
export function planTabs(tabs, manual = []) {
  const read = [], problems = [];
  let forms = 0;
  for (const t of tabs || []) {
    if (t.type && t.type !== 'GRID') continue;
    const isManual = manual.includes(t.title), isForm = FORM_TAB.test(t.title), isKnown = isManual || isForm;
    if (isForm) forms++;
    if (t.error) { if (isKnown) problems.push(`couldn't read "${t.title}" (${t.error})`); continue; }
    const { C, problems: why } = columnMap(t.header);
    if (isKnown && C) read.push({ title: t.title, C, manual: isManual });
    else if (isKnown) problems.push(`the form's questions changed in "${t.title}" (${why.slice(0, 4).join(', ')}), so it wasn't read`);
    else if (C) problems.push(`"${t.title}" has the form's questions but isn't a tab the sync reads, so it was left out`);
  }
  if (!forms) problems.push('it has no "Form Responses" tab');
  for (const m of manual) if (!(tabs || []).some((t) => t.title === m)) problems.push(`it has no "${m}" tab any more`);
  return { read, problems };
}

// A sheet's own settings the job depends on. Its locale decides how a Timestamp reads (en_US: 12/5/2026 9:30:00, month
// first), so a sheet in another locale isn't read at all: a day-first 5/11/2026 would pass as May 11 and come in again
// under a new key. Its time zone says what wall-clock time a Timestamp is; one that isn't Pacific is named (its rows
// still come in: their visit days are right, only their submission times are off). -> { stop } or { problem } or {}
export function settingsCheck({ locale, timeZone } = {}) {
  if (locale && locale !== 'en_US') return { stop: `its locale is ${locale} rather than en_US, so its dates could read day first` };
  if (timeZone && timeZone !== ZONE) return { problem: `its time zone is ${timeZone}, but its times are read as Pacific, so their submission times are off` };
  return {};
}

async function sheetsApi(as) {
  const { google } = await import('googleapis');
  const key = JSON.parse(readFileSync(SA_KEY, 'utf8'));
  const auth = new google.auth.JWT(as
    ? { email: key.client_email, key: key.private_key, scopes: ['https://www.googleapis.com/auth/drive.readonly'], subject: as }
    : { email: key.client_email, key: key.private_key, scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'] });
  await auth.authorize();
  return google.sheets({ version: 'v4', auth });
}
// -> { rows: [{ sheet, tab, line, manual, row, C }], problems: [...] }. A tab that can't be read is a problem of its
// own; the sheet's other tabs are still read. A sheet that can't be opened, or whose locale isn't en_US, throws.
export async function readSource(src) {
  const sheets = await sheetsApi(src.as);
  const meta = await sheets.spreadsheets.get({ spreadsheetId: src.id, fields: 'properties(locale,timeZone),sheets(properties(title,sheetType))' });
  const props = meta.data.properties || {};
  const set = settingsCheck(props);
  if (set.stop) throw new Error(set.stop);
  const tabs = [];
  for (const s of meta.data.sheets || []) {
    const { title, sheetType: type = 'GRID' } = s.properties;
    if (type !== 'GRID') { tabs.push({ title, type }); continue; }
    try {
      const r = await sheets.spreadsheets.values.get({ spreadsheetId: src.id, range: `'${title.replace(/'/g, "''")}'!A:Z` });
      const values = r.data.values || [];
      tabs.push({ title, type, header: values[0], values });
    } catch (e) { tabs.push({ title, type, error: String(e.message || e).slice(0, 120) }); }
  }
  const plan = planTabs(tabs, src.manual || []);
  const rows = [], read = [];
  for (const p of plan.read) {
    const { values } = tabs.find((t) => t.title === p.title);
    let n = 0;
    values.forEach((row, i) => { if (i && row && row[p.C.ts]) { rows.push({ sheet: src.label, tab: p.title, line: i + 1, manual: p.manual, row, C: p.C }); n++; } });
    read.push(`${p.title} ${n}`);
  }
  log(`${src.label}: ${read.join(' · ') || 'nothing read'} (${props.locale || '?'}, time zone ${props.timeZone || '?'})`);
  const problems = plan.problems.slice();
  if (set.problem) problems.push(set.problem);
  return { rows, problems: problems.map((p) => `${src.label}: ${p}`) };
}

/* ── supabase ──────────────────────────────────────────────────────────── */
// A call that fails names its step ("Supabase sign-in: fetch failed (ENOTFOUND)"): Node keeps the reason in e.cause.
async function call(step, url, opts) {
  try { return await fetch(url, opts); }
  catch (e) { throw new Error(`${step}: ${e.message}${e.cause && e.cause.code ? ` (${e.cause.code})` : ''}`); }
}
export async function login() {
  const email = process.env.AUTOMATION_EMAIL, password = process.env.AUTOMATION_PASSWORD;
  if (!email || !password) throw new Error('AUTOMATION_EMAIL/PASSWORD required (same creds gusto-sync uses)');
  const r = await call('Supabase sign-in', `${SB_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: SB_ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const text = await r.text();
  let j = {};
  try { j = JSON.parse(text) || {}; } catch { /* an error page, not JSON */ }
  const why = j.error_description || j.msg || j.message;
  if (!r.ok || !j.access_token) throw new Error(`Supabase sign-in failed: HTTP ${r.status}${why ? ` (${String(why).slice(0, 120)})` : ''}`);
  return j.access_token;
}
export async function rest(jwt, pathq, opts = {}) {
  const step = `Supabase ${pathq.split('?')[0]}`;
  const r = await call(step, `${SB_URL}${pathq}`, {
    ...opts, headers: { apikey: SB_ANON, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const text = await r.text();
  if (!r.ok) { const e = new Error(`${step} → ${r.status} ${text.slice(0, 220)}`); e.body = text; throw e; }
  return text ? JSON.parse(text) : null;
}

/* ── parsing ───────────────────────────────────────────────────────────── */
const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
// A day that is on the calendar ("2026-11-31" isn't). The database refuses one that isn't, and one such row fails its
// whole batch, so a typed one falls back to the submission day and a bad submission day gives no day.
export function realDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return false;
  const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return t.getUTCFullYear() === +m[1] && t.getUTCMonth() === +m[2] - 1 && t.getUTCDate() === +m[3];
}
// The date lives inside a free-text answer ("Wednesday March 11, 2026 Time 11:58am-2:05pm",
// "12-2pm", "3/11/26"). Fall back to the submission date, which is never blank.
export function parseVisitDate(answer, timestamp) {
  const t = String(answer || '');
  const stamp = String(timestamp || '').match(/^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const stampIso = stamp ? `${stamp[3]}-${String(+stamp[1]).padStart(2, '0')}-${String(+stamp[2]).padStart(2, '0')}` : null;
  const fromStamp = realDay(stampIso) ? stampIso : null;
  // Typed dates carry typos ("7/23/2925", a year in the 1900s). Only trust one that
  // lands in a plausible window AND isn't wildly far from when the form was submitted.
  const sane = (iso) => {
    if (!realDay(iso)) return null;
    const y = +iso.slice(0, 4), now = new Date().getFullYear();
    if (y < 2023 || y > now + 1) return null;
    if (fromStamp && Math.abs(new Date(iso) - new Date(fromStamp)) > 120 * 864e5) return null;
    return iso;
  };
  let m = t.match(new RegExp(`(${MONTHS.join('|')})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s*(\\d{4})`, 'i'));
  if (m) { const iso = sane(`${m[3]}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0')}-${String(+m[2]).padStart(2, '0')}`); if (iso) return iso; }
  m = t.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/);
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    const iso = sane(`${y}-${String(+m[1]).padStart(2, '0')}-${String(+m[2]).padStart(2, '0')}`); if (iso) return iso; }
  return fromStamp;
}
// California or New York, from the state answer; a blank answer goes by the tab (NY RESPONSES). Any other answer isn't
// a state the BA app has a board for, and most likely is a row pasted in the other form's column order (its state
// column then holds another answer), so the row is refused and named, never guessed at.
export function stateOf(answer, tab = '') {
  const a = String(answer ?? '').trim();
  if (!a) return String(tab).startsWith('NY') ? 'NY' : 'CA';
  if (/california/i.test(a)) return 'CA';
  if (/new york/i.test(a)) return 'NY';
  return null;
}
// A key starts with the Timestamp as the sheet shows it (en_US: 12/5/2026 9:30:00, month first, no leading zeros). A
// row whose Timestamp reads any other way (the column's format changed, a time typed by hand, a day-first 30/11/2026)
// would come in again under a new key, so it is refused and named instead. A day-first date that also reads month first
// (5/11/2026) can't be told apart here: settingsCheck keeps out a sheet whose locale isn't en_US.
const TS_SHAPE = /^(?:[1-9]|1[0-2])\/(?:[1-9]|[12]\d|3[01])\/\d{4} (?:1?\d|2[0-3]):[0-5]\d:[0-5]\d$/;
export function normStore(s) {
  return String(s || '')
    .replace(/\s*\[[^\]]*\]\s*$/, '').toLowerCase().replace(/&/g, ' and ')
    .replace(/\((rec|med)\.?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(llc|inc|the|dispensary|cannabis|co)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
function ratio(a, b) {                      // tiny Dice-coefficient on bigrams
  if (a === b) return 1;
  const g = (s) => { const o = new Set(); for (let i = 0; i < s.length - 1; i++) o.add(s.slice(i, i + 2)); return o; };
  const A = g(a), B = g(b); if (!A.size || !B.size) return 0;
  let inter = 0; A.forEach((x) => { if (B.has(x)) inter++; });
  return (2 * inter) / (A.size + B.size);
}
// name / pistil_name / aliases only — sales_key is a BILLING key shared by every branch
// of a chain, so matching on it would scatter responses across the wrong stores.
export function buildIndex(disp) {
  const idx = new Map();
  for (const d of disp) for (const c of [d.name, d.pistil_name, ...(d.aliases || [])]) {
    const k = normStore(c); if (!k) continue;
    if (!idx.has(k)) idx.set(k, []); if (!idx.get(k).some((x) => x.id === d.id)) idx.get(k).push(d);
  }
  return idx;
}
export function matchStore(raw, state, disp, idx) {
  const tries = [raw]; if (raw.includes(',')) tries.push(raw.split(',')[0]);
  for (const t of tries) {
    const hits = (idx.get(normStore(t)) || []).filter((d) => !state || !d.state || d.state === state);
    if (hits.length === 1) return { d: hits[0], how: 'exact' };
    if (hits.length > 1) return { d: null, how: 'ambiguous', candidates: hits.map((h) => h.name) };
  }
  let best = null, bs = 0;
  for (const t of tries) {
    const k = normStore(t); if (!k) continue;
    for (const d of disp) {
      if (state && d.state && d.state !== state) continue;
      for (const c of [d.name, d.pistil_name, ...(d.aliases || [])]) {
        const nk = normStore(c); if (!nk) continue;
        const s = ratio(k, nk);
        if (s > bs) { bs = s; best = d; }
      }
    }
  }
  return bs >= 0.9 ? { d: best, how: 'fuzzy', score: bs } : { d: null, how: 'unmatched', near: best && best.name, score: +bs.toFixed(2) };
}

// One row per response, built from the columns its own tab's header row named (columnMap). -> { rows, where, refused,
// skipped }: where[i] says where rows[i] came from ("sheet 1 NY RESPONSES row 510"), for the log; refused names the rows
// left out; skipped lists the keys left out because FORMS_SKIP_KEYS (a JSON list in .env) names them, responses that
// aren't visits, such as a test submitted to check a new form. The skip list is checked first, so a listed response is
// left out even when its answers would be refused.
export function buildRows(raw, disp, idx, skip = new Set()) {
  const rows = [], where = [], refused = [], skipped = [];
  for (const r of raw) {
    const { tab, row, C } = r;
    const g = (i) => (row[i] ?? '').toString().trim();
    const at = [r.sheet, tab, r.line ? `row ${r.line}` : ''].filter(Boolean).join(' ');
    const store = g(C.store);
    const key = [g(C.ts), g(C.rep), store].join('|').slice(0, 300);
    if (skip.has(key)) { skipped.push(key); continue; }
    if (!TS_SHAPE.test(g(C.ts))) { refused.push(`${at}: its Timestamp doesn't read like 12/5/2026 9:30:00, so it wasn't read`); continue; }
    const state = stateOf(g(C.state), tab);
    if (!state) { refused.push(`${at}: its state answer isn't California or New York (a row pasted in another column order?), so it wasn't read`); continue; }
    const m = store ? matchStore(store, state, disp, idx) : { d: null, how: 'blank' };
    rows.push({
      source: 'form',
      source_key: key,
      submitted_at: (() => { const d = new Date(g(C.ts)); return isNaN(d) ? null : d.toISOString(); })(),
      visit_date: parseVisitDate(g(C.when), g(C.ts)),
      rep_name: g(C.rep) || null, rep_email: g(C.email) || null, state,
      store_raw: store || null, dispensary_id: m.d ? m.d.id : null,
      activities: g(C.activities) || null, promo: g(C.promo) || null, aged_product: g(C.aged) || null,
      brand_presence: g(C.presence) || null, manager: g(C.manager) || null, photos: g(C.photos) || null,
      traffic: g(C.traffic) || null, est_units: g(C.units) || null, stock_status: g(C.stock) || null,
      connected_with: g(C.connected) || null, next_steps: g(C.next) || null,
      raw: { tab, when: g(C.when) },
    });
    where.push(at);
  }
  return { rows, where, refused, skipped };
}
export function unmatchedCounts(rows) {
  const m = new Map();
  for (const r of rows) if (r.store_raw && !r.dispensary_id) { const k = `${r.store_raw}|${r.state}`; m.set(k, (m.get(k) || 0) + 1); }
  return m;
}

// One row per source_key. A response pasted into a sheet twice (NY RESPONSES rows 510 and 513, 11/27/2026) gave
// the database two rows for one key in one upsert, which Postgres refuses (21000), so that whole batch failed on
// every run. The last copy read wins (main reads the hand-kept tabs last, as the old job did: Form Responses 1, then
// NY RESPONSES), and the repeats are logged by where they are, with whether their answers differ.
const sameAnswers = (a, b) => JSON.stringify({ ...a, raw: { ...a.raw, tab: '' } }) === JSON.stringify({ ...b, raw: { ...b.raw, tab: '' } });
export function uniqueRows(rows, where = []) {
  const byKey = new Map(), seen = new Map();
  rows.forEach((r, i) => {
    const s = seen.get(r.source_key);
    if (s) { s.at.push(where[i]); if (!sameAnswers(byKey.get(r.source_key), r)) s.same = false; }
    else seen.set(r.source_key, { at: [where[i]], same: true });
    byKey.set(r.source_key, r);
  });
  const repeated = [...seen].filter(([, s]) => s.at.length > 1).map(([key, s]) => ({ key, at: s.at.filter(Boolean), same: s.same }));
  const rowWhere = [...byKey.keys()].map((k) => { const at = seen.get(k).at; return at[at.length - 1]; });
  return { rows: [...byKey.values()], rowWhere, repeated };
}
// A key with an ASCII apostrophe can't sit inside single quotes in .env: wrap that value in backticks instead.
export function skipKeys(env = process.env) {
  const v = env.FORMS_SKIP_KEYS;
  if (!v) return new Set();
  let list;
  try { list = JSON.parse(v); } catch { throw new Error('FORMS_SKIP_KEYS must be a JSON list of source keys'); }
  if (!Array.isArray(list) || list.some((k) => typeof k !== 'string')) throw new Error('FORMS_SKIP_KEYS must be a JSON list of source keys');
  return new Set(list);
}

// The open form can start writing to a sheet this job doesn't know (a copy of the form with a sheet of its own, as on
// 11/28/2026, or a form unlinked from its sheet). Every sheet read then stays readable and stops growing, and each run
// would look healthy. The BAs file most days (July to December 2026 the longest wait between two responses was 6.7
// days), so a newest response on the form's own tabs more than STALE_DAYS old is a problem. Hand-kept tabs don't count:
// a row pasted there doesn't show the form still writes here. If the BAs move to the BA app's own report and the form
// goes quiet on purpose, this is the line that says to switch the job off.
export const STALE_DAYS = 7;
export function staleNote(raw, now = Date.now(), days = STALE_DAYS) {
  let newest = 0;
  for (const r of raw || []) if (!r.manual) { const t = +new Date(String(r.row[r.C.ts] ?? '').trim()); if (t > newest) newest = t; }
  if (!newest || now - newest <= days * 864e5) return null;
  return `no new visit report since ${new Date(newest).toLocaleDateString('en-US', { timeZone: ZONE })}: if the BAs are still visiting stores, the form may be writing to a sheet this job doesn't read`;
}

// The sync account reads the store list through the table's read rule, so a list cut short there (the account given a
// region, the rule rewritten) comes back with no error, and the run would write every report of the missing stores with
// no store. A state with fewer stores than this is that, never a real change (12/5/2026: 434 in CA, 384 in NY), so the
// run stops before anything is written.
export const MIN_STORES = { CA: 200, NY: 150 };
export function registryShort(disp, min = MIN_STORES) {
  const n = {};
  for (const d of disp || []) n[d.state] = (n[d.state] || 0) + 1;
  const low = Object.entries(min).filter(([st, k]) => (n[st] || 0) < k).map(([st]) => `${n[st] || 0} in ${st}`);
  return low.length ? `the store list came back short (${low.join(', ')}), so nothing was written: the reports of the missing stores would have lost their store` : null;
}

/* ── the run's record and the 9 AM card ────────────────────────────────── */
// One problem run is often a blip (the network, Google), so the card waits for two in a row. Its lines are private: only
// Gianni's copy of the email shows them. Each problem is a line of its own, newest first, with the day it was first seen
// (last-run.json keeps it): the job runs three times a day and the email reads the card once, so a problem that began
// since the last email never hides behind one already shown. The email shows five lines, then "And N more."
const ptDay = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: ZONE, weekday: 'short', month: 'numeric', day: 'numeric' });
export function cardFor(problems, failsInARow, at, since = {}) {
  const card = { producer: 'ba-forms', title: 'BA visit forms', at, lines: [] };
  if (failsInARow < 2 || !problems.length) return card;
  const list = [...new Set(problems.map(String))].sort((a, b) => String(since[b] || at).localeCompare(String(since[a] || at)));
  card.lines = list.slice(0, 5).map((p, i) => ({ id: `ba-forms-problem-${i + 1}`, tone: 'warn', urgent: true, private: true,
    text: `Since ${ptDay(since[p] || at)}: ${p.slice(0, 200)}` }));
  card.more = list.length - card.lines.length;
  card.note = `The visit-form sync has hit a problem on each of its last ${failsInARow} runs. Log: /tmp/ba-forms.log`;
  return card;
}
// -> { status, card } for a run with these problems, from the last run's record (pure). A record that can't be used
// (empty, null, edited by hand) starts the count again.
export function nextRecord(prev, problems, at) {
  const p = prev && typeof prev === 'object' ? prev : {};
  const was = p.since && typeof p.since === 'object' ? p.since : {};
  const fails = problems.length ? (Number(p.fails_in_a_row) || 0) + 1 : 0;
  const since = {};
  for (const x of problems) since[x] = typeof was[x] === 'string' && !isNaN(Date.parse(was[x])) ? was[x] : at;
  return { status: { at, ok: !problems.length, fails_in_a_row: fails, problems: problems.slice(0, 10), since }, card: cardFor(problems, fails, at, since) };
}
function writeJson(path, obj) {               // write, then rename, so a reader never sees half a file
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(obj, null, 1) + '\n');
  renameSync(tmp, path);
}
function recordRun(problems) {
  try {
    let prev = {};
    try { prev = JSON.parse(readFileSync(STATUS_FILE, 'utf8')); } catch { /* first run */ }
    const { status, card } = nextRecord(prev, problems, new Date().toISOString());
    writeJson(STATUS_FILE, status);
    writeJson(CARD_FILE, card);
  } catch (e) { console.error(`✗ couldn't record this run: ${e.message}`); }
}

/* ── main ──────────────────────────────────────────────────────────────── */
// The API hands back at most 1,000 rows a request (max_rows) and the store list grows every week, so it is read in
// pages, in a fixed order, until a page comes back empty (2026-11-25): one request would one day drop stores silently.
export async function loadRegistry(jwt) {
  const disp = [];
  for (let off = 0, n = 1; ; n++) {
    const got = await rest(jwt, `/rest/v1/dispensaries?select=id,name,pistil_name,aliases,state&active=eq.true&private=eq.false&retail=eq.true&order=id&limit=1000&offset=${off}`);
    if (!Array.isArray(got) || !got.length) break;
    disp.push(...got); off += got.length;
    if (n >= 60) throw new Error('the store list kept going past 60 pages');
  }
  return disp;
}
const upsert = (jwt, rows) => rest(jwt, '/rest/v1/ba_activity?on_conflict=source,source_key', {
  method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows),
});
// Postgres classes 21 (a key twice), 22 (a bad value, such as a date that isn't on the calendar) and 23 (a rule): the
// data's fault, so it is worth finding the row. Anything else (sign-in, network) stops the run.
const pgError = (e) => { try { return JSON.parse((e && e.body) || '') || {}; } catch { return {}; } };
export const rowsFault = (e) => /^2[123]/.test(String(pgError(e).code || ''));
export const pgMessage = (e) => String(pgError(e).message || (e && e.message) || e).slice(0, 140);
// Upserts in batches of 200. A batch the database refuses for one row's data is sent again a row at a time, so that row
// is named and the rest still land. send(rows) does the upsert (a stand-in in the tests).
export async function upsertAll(rows, rowWhere, send, problem, done = () => {}) {
  for (let i = 0; i < rows.length; i += 200) {
    const batch = rows.slice(i, i + 200);
    try { await send(batch); }
    catch (e) {
      if (!rowsFault(e)) throw e;
      for (let j = 0; j < batch.length; j++) {
        try { await send([batch[j]]); }
        catch (e2) { if (!rowsFault(e2)) throw e2; problem(`the database refused ${rowWhere[i + j] || 'a row'} (${pgMessage(e2)})`); }
      }
    }
    done(Math.min(i + 200, rows.length));
  }
}

async function run(problem) {
  const skip = skipKeys();
  const srcs = sources();
  const jwt = await login();
  const disp = await loadRegistry(jwt);
  log(`registry: ${disp.length} stores`);
  const short = registryShort(disp);
  if (short) throw new Error(short);
  const idx = buildIndex(disp);

  // A sheet that can't be opened is named and the other is still read.
  const raw = [], unread = [];
  for (const src of srcs) {
    try { const got = await readSource(src); raw.push(...got.rows); got.problems.forEach(problem); }
    catch (e) { unread.push(src.label); problem(`${src.label} couldn't be read (${String(e.message).slice(0, 160)})`); }
  }
  log(`sheets: ${raw.length} responses${unread.length ? ` (couldn't read ${unread.join(', ')})` : ''}`);
  if (!raw.length) throw new Error('no responses read');
  if (!unread.length) { const stale = staleNote(raw); if (stale) problem(stale); }
  raw.sort((a, b) => (a.manual ? 1 : 0) - (b.manual ? 1 : 0));   // hand-kept tabs last, so their copy wins

  const built = buildRows(raw, disp, idx, skip);
  built.refused.forEach(problem);
  const u = uniqueRows(built.rows, built.where);
  if (u.repeated.length) {
    const show = u.repeated.slice(0, 3).map((x) => `${x.at.join(' = ')}${x.same ? '' : ' (answers differ)'}`);
    log(`${u.repeated.length} response(s) in the sheets more than once, kept once: ${show.join(' ; ')}${u.repeated.length > 3 ? ` ; +${u.repeated.length - 3} more` : ''}`);
  }
  if (built.skipped.length) log(`left out ${built.skipped.length} response(s) listed in FORMS_SKIP_KEYS`);
  const unknownSkips = [...skip].filter((k) => !built.skipped.includes(k));
  if (unknownSkips.length && !unread.length) log(`FORMS_SKIP_KEYS lists ${unknownSkips.length} key(s) no sheet has`);
  const rows = u.rows, matched = rows.filter((r) => r.dispensary_id).length;
  log(`parsed ${rows.length} · store matched ${matched} (${rows.length ? Math.round(matched / rows.length * 100) : 0}%) · unresolved ${rows.length - matched}`);

  if (has('--report') || has('--dry-run')) {
    [...unmatchedCounts(rows).entries()].sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log(`   ${String(n).padStart(3)}x ${k}`));
    if (has('--report')) return;
  }
  if (has('--dry-run')) { log('dry run — nothing written'); return; }

  // unique(source, source_key) makes re-runs idempotent and lets a corrected sheet row (same submission) refresh its
  // parsed fields.
  await upsertAll(rows, u.rowWhere, (b) => upsert(jwt, b), problem, (n) => log(`  upserted ${n}/${rows.length}`));
}
async function main() {
  const problems = [];
  const problem = (p) => { problems.push(p); console.error(`✗ ${p}`); };
  try { await run(problem); }
  catch (e) { problem(String(e.message || e)); }
  if (problems.length) { process.exitCode = 1; console.error(`✗ finished with ${problems.length} problem(s)`); }
  else if (!has('--dry-run') && !has('--report')) log('done.');
  if (!has('--dry-run') && !has('--report')) recordRun(problems);
}
// Runs only when started as a program (launchd: node sync.mjs). The tests import this file for its pure parts.
const started = (() => { try { return realpathSync(process.argv[1] || '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (started) {
  const bad = badFlags(process.argv.slice(2));
  if (bad.length) { console.error(`✗ unknown option ${bad.join(' ')}: the job takes only --dry-run or --report`); process.exit(2); }
  main().catch((e) => { console.error('✗', e.message); process.exit(1); });
}
