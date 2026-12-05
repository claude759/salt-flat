# Working in this repo

Read this before changing anything. It is loaded by every Claude session opened in this folder.

This repo hosts several Wizard Trees web apps on GitHub Pages. More than one person's Claude
changes it, and every change goes straight to `main` with no branches and no pull requests. The
person asking for a change should never have to touch git. These rules keep that safe.

## Every change, every time

1. **Pull first.** Run `git pull --rebase --autostash origin main` before reading or editing anything. Someone
   else may have pushed since your last change, and editing a stale copy is how work gets lost.
   `--autostash` sets aside unsaved edits already in the folder (other people's work in progress)
   and puts them back afterwards; never discard them to make a pull succeed.
2. **Make only the requested change.** Edit only the files the request needs.
3. **Check it.** Run the check for the app you changed: NY Packaging `node tests/ny-check.mjs`,
   Production Pipeline `node tests/pipeline-check.mjs`, `node tests/pipeline-write-check.mjs`,
   `node tests/pipeline-sync-check.mjs` and `node scripts/pipeline-ci/check-sql.mjs`,
   Cultivation `node tests/cult-check.mjs`, Crew hours `node tests/crew-hours-check.mjs` (and
   `node tests/timesheets-check.mjs` / `node tests/ca-labor-check.mjs` when those pages change).
   If anything fails, fix it before pushing.
   Never push a failing check.
4. **Commit only your files, by name.** `git add <file> <file>`, never `git add -A` or `git add .`:
   this folder holds other people's unfinished work that must not ride along. Write the commit
   message as one plain sentence about what changed for the user.
5. **Push.** `git push origin main`. If it is rejected because someone pushed first, run
   `git pull --rebase --autostash origin main`, run the check again, and push again. Never force-push. Never
   rewrite, reset or revert someone else's commit unless the person you are working for asks.
6. **Confirm it is live.** GitHub Pages takes about a minute. Fetch the live page and look for a
   piece of text from your change before saying it is done. A Production Pipeline push also starts
   the Pipeline deploy job (below): check that its run for your commit passed before saying it is done.
7. **Report in plain English.** What changed, where to see it, and anything the person must do.

If a rebase conflicts on lines someone else just changed, keep both changes where they fit
together. If they truly contradict each other, stop and ask; do not pick a winner silently.

## NY Packaging app

- **File:** `labor-calculator-ny.html` (one self-contained page).
- **Live:** https://claude759.github.io/salt-flat/labor-calculator-ny.html
- **Who uses it:** the NY packaging crew, all day. A broken push breaks their board, so step 3 is
  not optional.
- **Who changes it:** Gianni and Kelsey (NY packaging lead), each through their own Claude.
- **Kelsey's sessions change only NY app files:** `labor-calculator-ny.html`, `tests/ny-*`,
  `supabase/ny-*.sql`, and this file. Every other app in this repo belongs to someone else.

### Adding a page

A page is two pieces and nothing else:

- a tab button in the nav: `<button class="tab" data-tab="mypage" data-beta>My page</button>`
- a container in `<main>`: `<div id="view-mypage" hidden> ... </div>`

The tab switcher finds them by name. **A new page keeps `data-beta` until its owner says it is
ready**: the crew does not see it, and it shows only when the address ends in `?beta`, for
example https://claude759.github.io/salt-flat/labor-calculator-ny.html?beta . Removing
`data-beta` is the launch.

### Data

- The app reads and writes live tables in a Supabase database shared with other apps. Everything
  saved from the page is real data the crew sees.
- **Structure changes** (a new table, a new column, a new access rule) can only be applied from
  Gianni's computer. Write the SQL to `supabase/ny-<what-it-does>.sql`, commit it, and tell the
  person to ask Gianni to apply it. Build the page so it keeps working before that happens.
- Never delete or bulk-update rows you did not create. Never run an UPDATE or DELETE without a
  WHERE that names exactly the rows meant.
- Timesheet rows marked **Gusto** are written by an hourly sync from Gusto on Gianni's computer.
  Hand edits to those rows are overwritten by the next sync; fix hours in Gusto instead.

### Decisions already made (add new ones here, so both Claudes know them)

- **Overtime is not a raise.** NY overtime is weekly, over 40 hours, and WTNY's Gusto week runs
  Saturday to Friday. A day with overtime shows a blended rate so hours times rate equals the day's
  gross pay, and carries a blue OT pill.
- **Uploaded (non-Gusto) workers are $25/hr.** Gusto workers use their roster rate.
- **Task costs absorb the day's actual payroll.** Each day's worked pay is spread over that day's
  task hours, so task totals always add up to real payroll.
- **5-pack units are single 0.7g sticks**, five per box.
- **Vape carts carry no weight.** They are costed per unit and stay out of every dollars-per-pound
  figure.
- **Sick pay** rows come from Gusto with no clock times and show a Sick Pay pill.

## Production Pipeline app

- **File:** `pipeline.html` (one self-contained page).
- **Live:** https://claude759.github.io/salt-flat/pipeline.html
- **What it is:** the CA harvest, trim and packaging plan from Victoria's DISTRO PIPELINE sheet as
  a week board, plus Strains, Supplies, Batches, Inventory and Plan vs actual pages.
- **Who uses it:** Victoria, the CA distro crew and Gianni. A broken push breaks their board, so
  step 3 is not optional.
- **Who changes it:** Gianni and Victoria (production manager), each through their own Claude.
- **Victoria's sessions change only Production Pipeline files:** `pipeline.html`,
  `tests/pipeline-*`, `supabase/pipeline-*.sql`, `supabase/pipeline-order.txt`,
  `supabase/functions/pipeline-*/` (the sheet save program and the sync programs), and this file.
  Every other app in this repo belongs to someone else. The deploy machinery stays Gianni's:
  `.github/workflows/pipeline-deploy.yml`, `scripts/pipeline-ci/` and `supabase/postgres/`.
- **The checks** (`node tests/pipeline-check.mjs`, `pipeline-write-check.mjs`,
  `pipeline-sync-check.mjs`, and `node scripts/pipeline-ci/check-sql.mjs`) make sure the page is
  whole, its script parses, every page is wired up, the sheet readers, models, save program and sync
  programs still give the right answers, and the SQL files are safe for the deploy job.

### How database and program changes go live (no Gianni needed)

- Every push to `main` that touches the pipeline runs the **Pipeline deploy** job on GitHub
  (`.github/workflows/pipeline-deploy.yml`, live since 2026-11-11). It runs the checks, then applies
  each file in `supabase/pipeline-order.txt` whose text changed, as the database role
  `pipeline_owner`, and deploys each `supabase/functions/pipeline-*` folder that changed.
- `pipeline_owner` owns the `public.pipeline_*` tables and functions and nothing else. A change that
  needs anything outside them (another app's table, `schedule_board`, auth, cron, pg_net, Vault)
  still has to be applied from Gianni's computer.
- A new SQL file goes in `supabase/pipeline-<what-it-does>.sql`, starts with `set role pipeline_owner;`,
  ends with `reset role;`, must be safe to run again, and gets a line in `supabase/pipeline-order.txt`.
  A failing file rolls back alone and the run goes red; fix it and push again.
- Watch the run at https://github.com/claude759/salt-flat/actions/workflows/pipeline-deploy.yml , or
  without signing in: https://api.github.com/repos/claude759/salt-flat/actions/workflows/pipeline-deploy.yml/runs?per_page=3 .
  Never put `[skip ci]` in a pipeline commit: it skips the deploy.
- Who may edit the sheet from the app, the edit switches, and the cloud sync jobs are set on the
  **Admin** page (beta, pipeline admins only), not in SQL.

### Adding a page

A page is three pieces:

- a button in `<nav class="views">`: `<button type="button" data-view="mypage" data-beta>My page</button>`
- a section beside the others: `<section id="view-mypage" hidden> ... </section>`
- one entry in the `RENDER` list in the script, `mypage: () => renderMyPage()`, plus that function

New pages get the board's light look by themselves. **A new page keeps `data-beta` until its owner
says it is ready**: the crew does not see it, and it shows only when the address has `?beta`, for
example https://claude759.github.io/salt-flat/pipeline.html?beta . Removing `data-beta` is the
launch. The check fails if one of the three pieces is missing.

### Where the data comes from

- **The plan** (Week board, Strains): the DISTRO PIPELINE tab of Victoria's WIZARD TREES workbook,
  read live by the browser every few minutes. **Supplies:** the DISTRO SUPPLY and ACCESSORY SUPPLY
  tabs, read the same way. The sheet is the source of truth: to change the plan, change the sheet.
- **Editing the sheet from the page** (releases 1a and 1b, ON for Victoria's real sheet since
  2026-11-12: Gianni switched on rewrites and adds on all three tabs): an Edit
  button shows only with `?beta`, only for people listed in `pipeline_editors` (admins add them on
  the Admin page), and only from this week on. Each save can be undone from its Done card. A + on
  each day's header in the Week and Month views (same rules, from today on) opens Add for that day. Every write goes through the save program in `supabase/functions/pipeline-sheet-write/`,
  which checks each edit against the sheet as it is right now; `CONTRACT.md` there is the agreement
  between the page and the program. The page builds edits in its EDIT MODEL block. Add no other
  way to write to the sheet, and don't loosen what the program refuses from the page side.
  Release 1b (built November 2026, beta) adds an Add row to a day's view: Copy a line, Jars, or
  Who's on. It writes one merged one-row line in the first empty row under that day's last line,
  styled like a matching line Victoria already has, never inserts rows, and refuses a full day.
  Each kind is switched on separately (`pipeline_write_settings.kinds_on`: 'rewrite', 'add'), on
  the Admin page. The save program reaches the real workbook only through its "anyone with the
  link: editor" sharing; if that sharing is ever tightened, share the workbook with the program's
  Google account (pipeline-writer) by name as an Editor first, or every save is refused.
- **The Batch Label Sheet** (the BATCH LABEL SHEET tab of the same workbook as DISTRO PIPELINE since
  2026-11-11) is read live by the browser every few minutes since 2026-11-13, through `BATR`, a word-for-word
  copy of the parser in `supabase/functions/pipeline-batches-sync/job.js` (the check fails if they
  differ: change job.js, then copy it again). Its hourly copy (`pipeline_batches`) still runs: COA links
  come from it by Metrc UID (a CSV has no links), and it is the fallback when the tab can't be read.
- **Everything else is copied into the database by jobs**, and the page reads the copies: the
  sheet's red cells every 5 minutes, the 2026 TRIM SHEETS hourly
  (pounds trimmed, and the estimates for trims to come), and Distru and Nabis stock every 30
  minutes. Plan vs actual also reads the CA task tracker (labor-calculator.html) directly.
- **Red cells, trim sheets and the batch sheet have cloud versions in this repo**
  (`supabase/functions/pipeline-{marks,trims,batches}-sync/`, deployed 2026-11-11 and switched
  off). Their timers run in the database since 2026-11-11 (red cells every 5 minutes, trims and
  the batch sheet hourly); a job that is off answers at once and does nothing. An admin moves each job
  off, then shadow (compares only), then write, on the Admin page, after pasting its source link
  there; the Mac jobs keep running until then. Victoria's Claude can change these.
- **These stay on Gianni's computer** and Victoria's Claude cannot change them: the lab dates and
  THC (from Metrc and the lab's COA emails), Distru and Nabis stock, the COA watcher that fills the
  Batch Label Sheet, and the hourly backup copy of the sheet's tabs (the restore point if a sheet
  edit goes wrong). If a change needs one of them to read something new,
  build the page so it works without it and tell Victoria to ask Gianni.
- **Structure changes** (a new table, a new column, a new access rule) on pipeline tables ship with
  the push (see "How database and program changes go live"). Build the page so it keeps working
  while the run is in flight.
- **Nothing private goes in this repo:** the repo and the page are public. Never commit the
  workbook's id, any other file id, a token, a key or an email address. The page gets the
  workbook id from the database after sign-in.

### Trying a change before pushing

- Serve this folder (for example `python3 -m http.server 8000`) and open
  `http://localhost:8000/pipeline.html?wb=<workbook id>&beta`. On localhost only, `wb` skips the
  sign-in and shows the Week board, Strains and Supplies from the live sheet. The id is the part
  of the sheet's address between `/d/` and `/edit`; use it in the address bar only.
- Batches, Inventory, Plan vs actual, red cells and trim pounds need a signed-in session, so check
  those on the live page after pushing (Victoria's login sees every page).

### Decisions already made (add new ones here, so both Claudes know them)

- **The board reads like the sheet.** Light page, days across, one lane per kind of work, solid
  fills like the sheet (trim light green, testing pale yellow). Trim and Who's on are one bubble
  per day; strain rows show the sheet's amounts in a pill ("500 5pk · 450 1g"). Details only on
  click, and a click opens only the item clicked.
- **Removed on purpose, do not bring back:** a label column down the left of the board, the key
  under the board, section header rows inside the board, the highlight-a-name chips and the strain
  search (a Go to date box replaced them), and the Details/Compact toggle on laptops.
- **The board scrolls sideways through the weeks** without paging, with a summary strip on top of
  each week.
- **Red on the sheet is red on the app** (red fill, red text, or some red words), and only while
  the cell still holds the text that was marked.
- **Units.** The task tracker's "5pk produced" counts sticks (divide by 5 for boxes); its labeled
  counts are boxes. A 5-pack is five 0.7g sticks. Jar plans are in pounds: 1 lb = 129.6 jars of 3.5g.
- **Plan vs actual.** The batch sheet's counts are the official actual; the task tracker is a
  reconciling line. Reaching 90% of plan counts as on plan. Labor shows person-hours, never dollars.
- **"Not in task tracker" flags.** A past day the sheet planned pre-rolls or jars and the task tracker
  has nothing for them gets an orange "Not in task tracker" bubble in that lane's tracker row, and
  counts as "not logged" (not "late") in the week strip. Logging the work clears it by itself. Anyone
  who can open the page can Dismiss one from its card, for everyone (`pipeline_flag_dismissals`,
  written only by `pipeline_flag_dismiss()`); the day's task tracker card then says who dismissed it,
  with Undo. Plan vs actual still lists those days as having nothing in the tracker.
- **Lab results before each Nabis pickup** (`pickupCoa()`). Each pickup from today on is checked
  against the strains its drop's testing line names: their Batch Label Sheet rows of the drop's own
  product (flower, or pre-rolls for a pre-roll drop), sampled from 5 days before the drop's first
  testing day to 3 days after its last. A strain is back, failed, or expected on the day Excelbis's
  usual turnaround gives (from the day the sample left, else from the planned testing day). The
  pickup gets "COA not back" when that day is on or after the pickup, "COA tight" when it is within 2
  days, 1 sample in 10 would be late, or a sample is past the 9-in-10 day; "Failed test" when the newest
  result failed. Shown as a tag on the pickup (never a fill), a section in its card, and "N COA risk" in
  the week strip. A testing line that names two drops gives no strains from a bracketed list.
- **Jar jobs without pounds.** Since late October 2026 jar jobs read "STRAIN --- 3.5G & 1.5G
  BUDTENDER SAMPLE" with no amount. Plan vs actual compares jars counted only for strains that have
  pounds on the sheet; jars of the others are shown beside the plan, and Inventory's "coming" leaves
  them out.
- **Trim estimates** = room lights x the site's average pounds per light over its last 3 trims
  (bigs plus littles). Trims under 1.2 lb per light are partial and left out of the average.
- **Inventory.** On hand = Distru ready + Distru in testing + Nabis available. Coming = planned
  packaging not counted yet, plus upcoming trims as bulk pounds (their packaging is not planned
  yet), within 2 weeks, 4 weeks or everything planned.
- **Batch Label Sheet THC:** labeled rows carry the COA's Total THC x 1.10; rows not labeled yet
  carry the COA value.
- **The COA watcher sets one status** (Victoria, 2026-11-19: "usually when they come back i update the status to"
  AWAITING PKG/LABELING): when a COA passes, the watcher on Gianni's computer changes that batch's STATUS on the Batch
  Label Sheet from exactly WAITING FOR COA to AWAITING PKG/LABELING, in the write that fills its numbers. A COA that
  failed sets FAILED TESTING the same way (Gianni, same day: "Yes, add that"; the status only, no numbers). Once per COA,
  no other status; a COA with no Pass or Fail changes nothing. A status typed back by hand stays.
- **Vapes on the Batches page** (Gianni, 2026-11-13). Excelbis tests the all-in-one vapes, but vapes
  never get rows on the Batch Label Sheet. The Batches view lists them in a Vapes band after Finished,
  from `pipeline_batch_labs` (the hourly lab job on Gianni's computer reads every Excelbis COA e-mail):
  a result is a vape when the COA's Type (else its Matrix) says vape, cart, concentrate, extract or
  distillate and its Metrc batch tag isn't on the sheet (`BAT.vapes()`). One group per lab order, the
  newest 3 shown. The batch code is the maker's (the COA's Batch#), THC is the COA's Total THC (not the
  x 1.10 label figure), Test is the COA's Collected day. Vapes stay out of the lab turnaround that
  dates expected COAs and the pickup lab check.
- **Lab results box** (top of Batches, 2026-11-13, after Gianni couldn't find new results at the bottom of
  the page): results back in the last 2 weeks per lab order (`BAT.labNews()`; a COA date typed on the
  sheet counts too) and samples still at the lab with their expected day. Show narrows the list to
  those batches until "Show all batches".
- **Test date opens the lab's order e-mail** (Gianni, 2026-11-13): the Confident "placed order" e-mails
  are copied hourly into `pipeline_lab_orders` by the lab job (cleaned of scripts, images and links) and
  shown in a sandboxed frame that runs and loads nothing. Matched by the COA's sample id, else by strain
  and the day the sample went out, within 3 days (`BAT.orderFor()`).
- **Batches read as a timeline** (Gianni, 2026-11-13): each batch is one step track (`btTrackHTML`), in
  its product's real order: flower Harvest, Trim, Test, COA, Pack, Pickup (packed after its COA); pre-rolls
  Harvest, Trim, Roll, Test, COA, Pickup (rolled before testing); vapes Test, COA. Done steps are filled,
  a blank step before a done one (or a blank Trim before any known later step) is passed, the next step
  is orange, planned or expected dates are dashed, a failed COA ends the track, finished batches have no
  next step. Rows with no UID, code, dates or THC are listed by name under their group.
- **Editing batches from the app** (Gianni's decisions, 2026-11-13; built 11/13, beta, the BATCH LABEL SHEET
  tab still switched off on the Admin page; a pen on each batch with a Metrc UID; `?beta&dry` checks a
  change against the live sheet without writing; save program CONTRACT.md "Release 1c"): through the save
  program only; Status, PCKG DATE, NABIS P/U DATE, TOTAL UNITS and BUDTENDER UNITS only (Status is a type-to-search
  box, Gianni's rule for every dropdown: `EDIT.pickFrom` takes the exact status in any case, else the one status that
  contains the text; anything else is refused and the last good status stays); a save finds its
  batch by Metrc UID and column header, never a row number; never the COA watcher's columns or formula
  cells; rows without a Metrc UID are not editable at first; ships switched off; the first real save is
  one value Victoria actually wants, after dry runs, with Undo. Later, Add a batch inserts a row under
  the drop's last batch (the no-insert rule is lifted for this tab only).
- **Who's on takes anyone, and Out** (Victoria, 2026-11-19: "i just need to add me, scott and britt out for wednesday
  12/2 ... ideally i can just edit in here"; Gianni: "Yes, build it"). The Who's on forms (Edit under Who's on, and Add)
  offer the crew first (`WEEK.ROSTER`), then everyone else the sheet's lines name (`WEEK.PEOPLE`: Vic shown as Victoria,
  Scott, Britt and the rest of `KNOWN`), and Out (the sheet's OOO) and WFH are statuses of their own. The crew is added as
  Distro, anyone else as Out. Three or more people sharing a status in a mixed line are written grouped, the way she
  groups them: "LORENZO DISTRO / VIC/SCOTT/BRITT OOO" (two stay "JUSTIN OFF / NOURI OFF / LORENZO OOO"). It writes the
  blue Who's on line; in the sheet she has mostly put managers' days out in the day's header, "(VIC OOO)", which the app
  reads the same way and does not edit.
- **Every pick-list on the page is typable** (Gianni's rule for everything built for him, 2026-11-13; the last plain
  selects converted 2026-11-15): a text box with suggestions (input + datalist), never a `<select>` (the check fails on
  one). Add's Line to copy ("day · words"), Who / Add someone, and the Admin page's scope boxes resolve what was typed
  with `EDIT.pickFrom` (the exact entry in any case, else the one entry that contains it); anything else is refused and
  the last good choice stays. A suggestion picked from the list is used at once; typed text waits for Enter or leaving
  the box, so typing "Lor" never adds someone on the way to a longer name. Enter in a picker never saves the card, and
  Save pressed straight from a picker box first shows what it picked (`ED_PRESS`), so nothing is saved unseen.
- **Each step of a batch's track is clickable** (Gianni, 2026-11-13: "I want each column clickable"). A step is a
  button that opens a small card under it (a bottom sheet on phones), drawn from `BSTEP.card` (the BATCH STEP MODEL
  block) and the row's facts: Harvest (day, room, site, trim sheet pounds, and the Metrc harvest from
  `harvestReport(row)`, below), Trim (days, trim sheet tab, pounds, "rolled
  from flower batch X", or why the trim isn't known), Test (when the sample went out, the lab's order e-mail, the order
  on Confident LIMS), COA (day, result, THC, the COA link or the Confident results, the expected day), Pack/Roll and
  Pickup. Each has "Show <day> on the Production schedule". No links inside a step: they live in its card. For an
  editor (the pen's rules), Pack/Roll and Pickup cards have a Change date box whose Save opens the batch card on that
  date and saves through it (same checks, dry run, Done and Undo). The batch card's top is the batch's track with
  those two dates under their bubbles; Status and units stay below it. One card at a time: the pen and "open it"
  close the step card (a day typed there goes into the batch card, unsaved), and a step click never opens beside a
  batch card with a change. A step card's facts are keyed by the sheet row (`BSTEP.rowKey`), never the UID alone, since
  one UID can be typed on two rows. Save is checked again at the press and after each read; when it can't go ahead the
  card stays open with the typed day and the reason. The order link is the one the batch's lab sample number names; an
  order e-mail matched only by strain never overrides it, and says so when it is all there is.
- **The Harvest step shows the Metrc harvest, with a printable report** (Gianni, 2026-11-13: "Harvest (pdf harvest
  report from Metrc)"). Metrc's API has no harvest PDF, so the page draws its own from `pipeline_harvests` and
  `pipeline_batch_harvests` (filled every 3 hours by the job on Gianni's Mac). Pure part: the HARVEST MODEL block
  (`HARV`); page part: `harvestReport(row)`, `loadHarvests`, `bpopHvHTML`, `openHarvestPrint`. Harvest names repeat
  across sites, so a linked name is the harvest under the batch's own site (its code's; a pre-roll's is the one flower
  batch it was rolled from, `btFlowerOf`), else under the license the job linked, else the only harvest of that name,
  flagged "Metrc lists this harvest under X; the batch code says Y" when sites differ; several and none at the batch's
  site: each is shown, saying the name is used at more than one site. A blend mixes sites by design, so the batch's
  site (and that flag) applies only to the part harvested on the batch's own day; its other parts go by the linked
  license, else their only harvest (no flag), else every candidate. A linked name with no harvest row says "Not read
  from Metrc yet"; a tag with no link says "No Metrc harvest is linked to this batch yet" plus the 3-hour hedge, on
  paper too (a batch new to the sheet reaches the job in up to about 4 hours, so never "Metrc has none"). Strain:
  Metrc's, else the sheet's (strain codes without names exist). Weights in pounds first, grams small; a finished
  harvest's current weight is "Left at finish (moisture loss)", never "Still in harvest" (Metrc writes it off at the
  finish). A blend lists one folded section per harvest, oldest first. Each section lists the other batches on the sheet from that harvest; a click
  shows just that batch (the Lab results box's Show filter; it clears a typed search first). Print / Save as PDF opens a
  one-page report over the page and the print dialog; while it is open, printing prints only the report
  (`body.hv-printing`), on its own named page (`@page hvreport`, Letter portrait), so printing any other view keeps the
  browser's paper and layout. The report's timeline states come from the board's own rule (`btTrackStates`). The report is built
  from page data only: no links, images, scripts, ids beyond the batch's Metrc tag, or e-mail addresses. Egress: the
  one-row meta at each Batches read; the links and only the harvest rows linked to the sheet's batches (`.in('name')`,
  60 a request), again only when `pipeline_harvests_meta.changed_at` moves, a new batch's harvests weren't asked
  for, or on Refresh (a not-quiet read more than 30 seconds after the last). Vapes have no Harvest step. Not signed in: the card says the harvest isn't read here.
- **Batch V2** (beta, view only; Gianni 2026-11-13: "an experimental page called batch V2"): `data-view="batches2"`,
  after Batches. Since 2026-11-18 it is **the Canvas only** (below). **The Timeline was removed 2026-11-18** (Gianni:
  "drop the Timeline too", then "Yes, delete it" to deleting its code): its lanes and bubbles, the On hand column, the
  hub's In band and out rows, sales by week as bubbles, the rail, the trace overlay and Go to date are gone, and so are
  Flow's step columns (retired 2026-11-17) and the Stages columns (dropped the same day). Do not bring any of them back
  unasked. What follows is what still holds for the model, the reads and the cards the Canvas shares.
  - **The model** is the BATCH V2 MODEL block (`BT2`; pure, tested in the check). Harvests come from the DISTRO PIPELINE
    harvest lines and the batch codes (merged per room and day; a code's day wins over HRVST DATE when the room's other
    batches or a harvest line agree, else the harvest is marked amber); trims from the trim sheets (done, pounds) and the
    plan (planned); drying links a harvest to the next trim of its room whose tab lists its strains. Harvest pounds are
    the Metrc wet weight of every Metrc harvest (one per strain) of that site, room and day (`BT2.metrc`), from the
    page's own read of `pipeline_harvests` (`b2LoadMetrc`, signed in; again only when `pipeline_harvests_meta.changed_at`
    moves, the days grow, or Refresh), never the Batches page's linked-only `loadHarvests` read. Each Metrc harvest
    counts once: one with a room before one without, then the nearer day, the earlier, the lower room. Trim estimates are
    the board's. Pounds and units only, never dollars.
  - **Metrc lots** (Gianni, 2026-11-15): signed in, `b2LoadFlow` reads `pipeline_flow_lots` (one lot per site, room and
    Metrc harvest day, written hourly by the flow job on Gianni's Mac through `pipeline_flow_save`): the one-row
    `pipeline_flow_meta` each poll, the rows again only when its `changed_at` moves or on Refresh; without the table (or
    signed out) the page works as before. Lots and the Metrc harvests (2026 on) are a third harvest source in
    `BT2.build`: each joins the sheets' harvest of the same site and room within 2 days, else is a harvest of its own; a
    voided (archived) or weightless Metrc harvest is no harvest; "A / B / C" is each strain. A lot with no trim in its
    room dries to the one unclaimed trim of its site 3 to 30 days on that lists its strains (else whose plan named its
    room), else Metrc's first packaging day is its trim ("first packaged", never "trimmed"). **"Left" means our six
    licenses** (the four grows, the Filifera distro, Imperial's distro; Nabis is not counted). **Trim is by product name
    only** ("Bulk Trim" / "Trim"; Sugar Leaves is flower); left is flower in flower-equivalent pounds (jar and 5-pack
    3.5 g, 1g 1 g, pouch and pre-roll 1.5 g, vapes 0). Stock is traced by Metrc tag lineage, batch codes only as a
    fallback, never both. Blends follow their parents, each weighted by what it held when the blend was made, else split
    equally. A package Metrc archived without finishing was never made. A harvest name Metrc wrote another way still
    makes its lot. A lot's first packaging day is its earliest packaging (never a lab sample's or a sale's day). The trim
    card has "Where the pounds went" (`went`: sold bulk by buyer, Nabis, Distru, labs, written off, in transit, not read
    yet, not accounted for, still at our licenses). Today's amounts only, never worked-out past ones; the job records
    each day's numbers for a history view later.
  - **Testing** (Gianni, 2026-11-15; `BT2.labGroups`): one send per lot (samples of one lot, or one site's pre-rolls,
    sent within 2 days), placed by Metrc lineage (`pipeline_batch_harvests`, read with the Metrc harvests), else the
    sheet row; a send more than 21 days after its lot's last day is a unit of its own. Days are the Batches track's
    (`BAT.labDays`): TEST DATE, else the lab's Collected, else the manifest; COA RETURN DATE, else the COA e-mail. A COA
    still out is expected on `BAT.coaOutlook`'s day (pickupCoa's rule), late past the 9-in-10 day, gone after 30 days;
    "no COA" only while someone still waits; "not all" when the rest came back; a fail is amber, never red. A retest is a
    send of its own; a COA RETURN DATE typed ahead is not a result; a sheet date before the harvest, or a TEST DATE over 60
    days ahead, is left out and the card says to check the year. Vapes are not on Batch V2 (the Batches page's Vapes band
    has them). Lab results load on open, every 10 minutes at most on the polls (`b2Labs`), and on Refresh; signed out,
    only the sheet's dates. The lab card (`b2LabHTML`) has each batch's Test and COA facts (`BSTEP.card`, `b2StepHTML`).
  - **Pack** (Gianni, 2026-11-16; `BT2.packGroups`): from the Batch Label Sheet's PCKG DATE and counted units (the
    official actual), re-read back to 1/1/26 for Pack only (`b2PackRows`, only while the rows shown are the live read's).
    Pounds = units x grams (jar and 5-pack 3.5, 1g 1, 1.5g and pouch 1.5), never the bulk weight. Failed rows are never
    drawn (the Jars card counts them); a (UID, product) typed twice counts once. Placed as Testing places a tag
    (`BT2.placeTag`). A PCKG DATE ahead, and jars the sheet plans for a strain only one lot holds unfinished, are planned;
    when two lots hold it, nothing is drawn and both lots' cards say so. Words never say "packaged".
  - **Sales by week** (Gianni, 2026-11-16) now live only in the week and channel cards (a pickup card's "What Nabis sold
    to stores", the Distru and bulk cards): the flow job's weekly block in `pipeline_flow_meta.summary.sales` (no table;
    only the payload's units and samples), read through `b2LoadFlow`'s meta poll (`sales_sig`), the body again only when
    the sig moves; a block the page can't use is not read again until its sig moves (`B2.salesBad`) and the line under
    the title says "Couldn't read the sales.". N and D are the sales app's Sales-by-Type numbers (samples in, vapes out);
    Nabis lines dated today or later are scheduled; bulk is from Metrc by origin license, clipped at the Mac's Metrc copy
    (weekday mornings). The sales app's numbers more than 26 hours old turn the cards' source line amber.
    `pipeline_flow_save` drops a sales block whose keys name money. Never shown: store names, money, Nabis stock in
    "left", or "transferred to Distru" (Distru is our distro's software).
  - **The 25th distro** (Gianni, 2026-11-16; `BT2.hub`): the Filifera distro license in the 25th building; in 2026 it
    packed every jar, 5-pack and pre-roll, pulled every lab sample, and shipped every Nabis pickup and Distru delivery.
    "In" is only a move into the 25th distro (Metrc's move day, flower of 1 lb or more, a move between our licenses, never
    a sale; only flower moves set its days); Imperial's distro is not counted, and trim on a move that doesn't say which
    distro never counts in an In. To Nabis is one per pickup (Metrc, a transfer into Nabis's warehouse, days in a row
    joined; the sheet's planned pickups after Metrc's copy are planned, with pickupCoa's lab risk; days after today joined
    apart from today's). To Nabis and Nabis sold are never added together. Pre-roll units of grows that start, roll or
    send within 2 days of each other are one run. Data: `went.to_distro_by`, `went.nabis_by`, the sales block and the
    sheet's drops.
  - **Find** (Gianni, 2026-11-17) sits in the top row and is typable (`EDIT.pickFrom`), by lot or by strain (`F.strains`
    from `BT2.flowView`: a lot's Metrc strains, its harvest's and its trim plan's, else its trim tab's; "A / B" is each;
    "Smoothie #6" is under its own name and under Smoothie). A strain picked shows a strip under the title (`b2fStrainSync`,
    `B2.fstrain`): a button per lot that holds it, with that strain's flower still ours, "+N lots in All 2026", and
    Clear; the Canvas's other lots dim. A strain in one lot goes to it at once. Text used by leaving the box waits for the
    press under way (`B2.fdown`). The strain is never in the address. **One name per strain in Find** (`BT2.strainMerge`,
    Find only: `PIPE.strainKey` and every other page keep the names as written): spaces ("Flash Bang", "Flashbang"), a cut
    without its # when the name is known alone ("Black Light 27"), crosses written short (`FLOW_ABBR`: ZB Zangbanger, DM
    Dark Matter, LL Limelight, NY New Yorker, BM Black Magic, SM Smoothie, Zang or Zan Zangria), PHENOS, and `FLOW_SAME`.
    Not merged: W, BB, Wiz OG, a cross written the other way round. The Week board's removed strain search stays removed.
  - **The dark look** (Gianni, 2026-11-17: "Add a dark look"): Light | Dark at the right of the top row, dark by default,
    kept in the browser (`pipeline.flow.look`), never in the address. `b2fDark()` makes `render()` leave `data-light` off
    and set `body.b2f-dark`; every dark rule is scoped `body.b2f-dark ...`. Same meanings in both looks: purple for what is
    planned, amber for a warning, never red. Text at 4.5:1 or better; check a new card or row in both looks.
  - **Cards, the address, the line under the title.** Every card docks on the right on laptops (`#b2-pop`; the page
    makes room, `body.b2f-open`; `B2.hold` keeps that room through a redraw), a bottom sheet on phones; a click opens only
    the item clicked. A card's links (`data-b2`) open the harvest, trim, move ('i:'), lab, Jars, pickup ('n:'), run and
    week ('w:', 'k:') cards through `b2Open`. The item picked is in the address (`&sel=<id>`), and All 2026 (`&show=all`);
    old `&mode=` links open the Canvas. **No summary sentence** (Gianni, 2026-11-17: "this stuff is just clutter please
    remove"): the line under the title (`#b2-sentence`) says only what couldn't be read. **Open items throb** (Gianni: "a
    faint throbbing glow"): a COA still out, and a move in or a Nabis pickup Metrc hasn't marked received (`went.open_by`
    on a lot, `[[day, 'distro' | 'nabis', lb]]`, from the flow job, live since 2026-11-17; open only on a check under 6
    hours old). Never on a plan.
  - **The Stages model** (Gianni, 2026-11-17: a picture of a production-chain tool, "a bit more like this"):
    `BT2.stageView(F, HB, { outs, today, waitIn, waitPick })` over `BT2.flowView`'s lots and `BT2.stageTrace` give the
    Canvas its rows: a lot's harvest, trim, move in, test, and **a row for each packaged product** (a strain and a unit
    type: 3.5g jars, pouches, 5-packs, 1g and 1.5g pre-rolls; pouches ride their jars' row; jars follow the test,
    pre-rolls come straight from the trim), and where it went (Nabis pickups by day, Distru deliveries, Packaged and Flower
    still ours, bulk buyers). **A click lights what the item came from in gold and where it went in blue** (gold
    is not a warning here). **Where each packaged product went is the flow job's `went.products`** (Gianni's Mac, hourly,
    since 2026-11-17): keyed by the batch's Metrc tag (the Batch Label Sheet's METRC UID), then by unit type, `{ nabis:
    [[day, units]], distru, left }`, counted from the packages made from that tag (a blend's units split equally). Units,
    never dollars; store names never shown. The card (`b2sCardHTML`) has three figures, came from, went to, and the other
    cards one press away. Planned pickups shown: from today as far ahead as the sheet plans them (21 days until 2026-11-23). Default "Last 90 days", or "All 2026" (`B2.fscope`).
  - **Canvas: Batch V2's one view** (beta, view only; Gianni, 2026-11-18, of the Stages view: "I think you
    misunderstood. I wanted view like this but combined with the timeline view in a sort of free floating space where the
    user can scroll in any direction", then "Yes, build it" to the mockup). No view buttons (`B2.mode` stays 'cv'); the
    Stages and Timeline buttons were dropped the same day and their code deleted ("Yes, delete it"); old `&mode=tl`,
    `&mode=st` and `&mode=flow` links open the Canvas. The Canvas is the
    Stages rows, each on its own day (30px a day): a lot's harvest, trim, Test and COA along one row (a test is two rows,
    the day the sample went out and the day its result came or is expected, when both are known: `BT2.canvasLab`), a
    stack of product rows (a strain and a unit type) under a heading at each packing day. **Two sections, not a strip per
    facility** (Gianni, 2026-11-18: "doesn't this get transferred to 25th first before being packaged?", then "instead
    of having rows dedicated to specific facilities there's one row for the harvest/trim grow section and one for the
    distro", then "Yes, build it" to the mockup): **Grows** on top, every facility together (Olympic too; the harvest's
    square is its grow's colour, the strip's label is the key), holding only each lot's harvest and trim; under it the
    **25th distro**, framed in blue down to the pickups' row, holding each lot's move in ("23rd RM2 · in · 85 lb", the
    model's `L.inn`, kind 'i': one per lot, its first move day to its last, flowView's pounds), then its Test, COA and
    product stacks, because every lot is tested, packed and shipped from there. The line from a trim down into its move
    is the one link with its own colour at rest (`path.mv`, `--s-mv`). In the model the test and the products hang off
    the move, not the trim; bulk buyers and flower left at the grow leave from the trim, flower left at the distro from
    the move. A move in or a pickup Metrc hasn't marked received throbs (`waitIn`, `waitPick`, the flow job's
    `went.open_by`). A lot with no move read starts its distro row at its test (which then names the lot). **A trim row has two lines**
    (Gianni, 2026-11-18: "on each trim I want the number of lbs trim (to the second decimal) and under it the what
    remains in METRC from that trim"): its pounds to two decimals (the trim sheet's bigs + littles; Metrc's flower when
    no tab has the trim; "≈" an estimate while it is planned), and under them "85.00 left in Metrc", the flower Metrc
    still shows at our licenses from that lot (`L.t.sheet`, `L.t.left`; the flow job sends packaged and left flower
    to the hundredth of a pound since 2026-11-18); a planned trim, or a lot with no Metrc lot read, has no second line. **Each bulk sale is its own row** (Gianni,
    2026-11-18: "I want bulk transfers to be their own bubbles in the cultivation section"): "Bulk sold Nov 9 · buyer · 7 lb + 1 trim",
    on its real day like every row (Gianni, 2026-11-19, of a Nov 9 sale drawn past today's line: "when did it happen? has it
    even happened?"), with the lot's rows in Grows (a sale from the 25th distro: with its distro rows), from the flow job's
    `went.bulk_by` (`[[day, buyer, flower lb, trim lb, 'grow' | 'distro']]`, since 2026-11-18; a lot without it links the
    trim straight to its buyers); its link on to the docked buyer is the flower only (`L.bulk`, kind 'b'). Rows are
    packed as high as they fit in their section. **Every row sits on its real day and never moves right** (Gianni, 2026-11-19: "check for
    other misaligned bubbles. The goal is readablity here"; before, tests sat up to 3 days late and product stacks up to
    10): where an earlier row of the lot is in the way it drops to the first free line under it (`canvasLay`'s `unit`);
    a test and its COA stay on one line, and close pickups go on a second line of their row (`pickRows`); hover (or the pick) draws a band over its real day or days and rings those
    dates. **Three things stay put while it is dragged**: the dates on top (month, weekday letter, day; a month's name
    stays in view while any of its days is), the Nabis pickups on their days in the 25th distro's row at the window's
    bottom, and what has no day (Distru deliveries, Packaged and Flower still ours, bulk buyers) in a column docked
    at the right, with a little map of the whole canvas under it (a press jumps there). It drags in any direction; Today
    puts today's line three fifths across. Model: `BT2.stageView` (the Stages model; since 2026-11-23 it also gives `end.lab` and each planned pickup's drops,
    strains and lab check), laid out by the pure
    `BT2.canvasLay(V, { w, today, top })` from the rows' measured widths (its `sites` are the two sections, 'GROW' and
    'HUB'; each position carries its `band`). Page: `b2cBody`, `b2cFit`, `b2cLinks`,
    `b2cGuide`, `b2cMini`, `b2cToday`, `b2cSee`, `b2cWords`, classes `b2c-*`; it is drawn in the Stages box
    (`#b2-stage`; `b2sOn()` means the Canvas), so the click, the gold and blue trail, the card (`b2sCardHTML`), Find,
    the strain's dimming, Light | Dark and `&sel=` are the Stages view's own code. Links are thin curves, faint at rest;
    those into the docked column are drawn only when lit; on a scroll only the links into the pickups' row and the
    docked column are drawn again. One set of rules for both looks (the `.b2s` box's `--s-*` variables; no
    `body.b2f-dark .b2c-` rules). Phones: the box scrolls natively, the column sits under it and its links are not drawn.
    A change of the lots shown opens on today again (or on the item picked). Not on the Canvas, and so not shown anywhere
    in Batch V2 since the Timeline went: sales to stores by week as rows (the week cards still have them) and the On hand
    column (what is still ours is the docked column's Still here rows and each lot's card).
    **Tidied 2026-11-23** (Gianni, "Tidy Canvas first", after a review of the planning views): no standing hint sentence
    above it (only "No lots to show yet." when empty); planned trims, harvests and pickups show as far ahead as the sheet
    plans them (the 21-day cut, `FLOW_AHEAD`, is gone: it hid half of them); a planned pickup reads "To Nabis" with "6
    strains" as its number (the strains its drops' testing lines name, `b2Drops` to `pickGroups`, BULK left out; else its
    drop; else "planned"), and pickupCoa's risk joins the title in amber words ("To Nabis · COA tight", `b2PickRisk`, the
    page's `COA_WORD`); a pickup dated today or before that Metrc's copy doesn't have yet has none. Its card's Lab tile is
    the whole check (`chk`: On track, COA back, Can't check yet, or Not checked when no drop could be checked), never an
    all-clear the check didn't give. "Loose flower" is **"Flower still ours"** (it was never loose only: packaged flower
    counts at its flower-equivalent weight), with its lab split under it in whole pounds that add up to the total ("129
    passed · 148 in testing · 125 untested", `stageView`'s `end.lab` from each lot's `left_by_lab`, `b2HereLab`).
    **A lot's card is a summary** (Gianni, 2026-11-24, of the docked card: "this looks really messy on the right, can you
    do a better job of summarizing over there?"; `b2sLotHTML`): whichever of a lot's rows was clicked, the three figures,
    then its steps in one short list (harvest, trim, into the 25th distro, test, products; the clicked one lit; each opens
    its own card, which keeps the full detail), "Where the N lb went" as one bar and rows that add up to the flower
    packaged (still ours with where and lab stage, then the flow job's went keys; amber when they don't add up or a part
    isn't accounted for), products (packed with units, planned as one line per unit type), and the rest folded under
    Details (trim leaf, the move between our licenses, Metrc's harvest names, what "still ours" counts).
    **An estimated harvest before each planned trim that has none** (Gianni, 2026-11-24, "Yes, draw them", after asking
    "why do some of these projected trims not have a harvest?": the pipeline sheet has carried no harvest lines since
    March 2026, so a harvest shows only once Metrc or the Batch Label Sheet has it). It sits its grow's usual drying before
    the trim (`BT2.harvestEst`'s `dry`: the middle of the grow's last 5 lots' harvest to trim start with a trim sheet tab,
    3 to 30 days, from every lot, never Metrc's "first packaged" day; 9 days with fewer than 2), drawn as planned ("Oly RM3
    · ≈ harvest", dashed purple), and its tip and card say why and that Metrc will have the real day (`b2sEstWhy`; a day
    passed says whether Metrc shows no harvest yet or its harvests aren't read). None until Metrc's harvests are read
    (`stageView`'s `est: !!B2.hv`), and none where a harvest of the same grow 3 to 30 days before dried to no trim or a
    later one (`noEst`: Metrc writes Olympic's rooms its own way; its Oct 10 room 1 harvest was the Oct 20 room 2 trim's).
    Two planned trims of one room each get one, as the sheet plans them. Model: `stageView`'s `L.h.est`, `estDays`,
    `estN` (`none` stays true: no harvest is known).
- **On hand page** (beta, view only; Gianni, 2026-11-18: "I wand some way to see how much packaged product is on hand (for
  distu or Nabis) at any given time especially at future dates", then "we'll probably want to know the amount per unit type
  and strain type"; he turned down a line chart and a strain-by-type board with a day picker, and of four further mockups
  picked the weeks-across table: "I like this one the most"). `data-view="onhand"`, after Inventory, on the app's dark
  base. One table: a row per unit type (3.5g jars, Pouches, 5-packs, 1g and 1.5g pre-rolls; no vapes; loose flower in its own row since step 3), summed over
  its strains; a click opens that type's strains with stock, most first (Gianni, same day: "I want this to just be the unit
  types available in Distru/Nabis but when clicked, it shows the available strains"),
  a column for today and each of the next 6 weeks; a cell reads "1,131 + 366 N": units at our distro (Distru) plus units
  at Nabis, amber "Nabis out" from the day Nabis runs out (a type's row says how many strains are out). A strain's row opens what changes
  it. Today is the stock copy (`pipeline_inventory`, the Inventory page's own read; Nabis = available plus on orders).
  Ahead is `OH.project()` (the ON HAND MODEL block, pure), a day at a time: stock in testing at Distru ships after its
  result (passed counts as ready; the rest after about 5 days); packing planned on the sheets lands the first day the
  sheet has the line, skipped when Distru already holds that product in testing (the Inventory page's rule), jars ready
  at once, pre-rolls tested after they are rolled; a jar line with no pounds on the sheet is estimated at what a counted
  jar line usually came to, its pouches too (marked ≈); what is in transit to Nabis arrives the next day; each Nabis
  pickup still to come on the sheet tops Nabis up to 3 weeks of that product's Nabis sales from what our distro has
  ready (`OH.COVER`); each working day Nabis sells a fifth of the product's weekly pace (its own weeks on hand; the
  middle pace of its unit type when it has none; when Nabis holds none of a unit type at all, a share of that type's Nabis
  sales a week over the same 3 weeks, by what each strain holds: 2026-11-23, Nabis had no pre-rolls and the pickups sent none) and Distru's own deliveries take a fifth of the unit type's weekly
  pace over the last 3 full weeks of the sales block, shared by what each strain has ready. **These rules are Claude's
  assumptions, said on the page's note; Gianni has seen the mockup's numbers but not confirmed the rules (the 3 weeks
  above all): ask before leaning on them.** Page: `ohInput` (the inputs, from `S.inv`, `S.act`, `S.drops`,
  `B2.sales`), `renderOnHand`. **Step 1 of the planning views** (Gianni, 2026-11-23, "Yes, build step 1", after a
  review that put the planning view here rather than on the Canvas): a **Runs out** column after the name (the first day
  Nabis has none: "Today" when it has none now while our distro has some; a product not made yet, none anywhere, isn't
  out; a unit type's soonest, with how many of its strains run out), a type's strains sorted soonest first; **no tint by
  size** (amber is the only colour that draws the eye: "Nabis out" cells get a faint amber fill, and a week Nabis runs out
  in but is refilled before its end a thin amber edge); **≈** on every week, and on a Runs out day, that rests on an
  estimated packing line (a jar line with no pounds, and every planned pouch amount: `OH.project`'s row `est`); a purple
  **+N** over the number in the week planned packing lands; a click on a strain's week opens **only that week** (start,
  each change on its day, the days Nabis has none, what Nabis sells and our deliveries take from the model's per-day
  `mv`, end, and a link to that week's Monday on the Production schedule), a click on its name still opens everything
  that changes it; planned pre-roll work the sheet gives **no count** for (a pre-roll line with no number, unless it is
  already in testing at Distru, or a block typed as other such as "PREROLLS FOR JAN", never a job for someone, `ACT.jobOf`,
  or a supply or day-off line: `ohInput`'s `blind`) is said, never counted as nothing: a "Can't tell" button lists it and
  the weeks it falls in (`OH.inWeek`) show a grey **+?** on the pre-roll rows. 1.5g pre-rolls are green, never the
  purple that means planned.
  **Step 3: loose flower by strain** (Gianni, 2026-11-23, "Yes, build step 3", and his answers the same day). The page is
  titled "On hand"; a "Loose flower, lb" row sits above the packed rows (not in the units total, "All packed units"), and
  opens to its strains and "Other strains on trims to come". A cell is pounds that passed their lab test at our distro +
  not passed yet ("69.2 + 94.3 not passed" on the total's Today; a faint 0 when there is none); a purple +N where flower
  passes that week; a grey −? where planned pre-roll work with no count takes flower (on a strain's row only when it names
  that strain); a thin amber edge on a week a planned job comes up short; Runs out is the first day a planned job comes up
  short (amber ones only, ≈ when its need is estimated), the pounds under it all its short jobs together. Packed rows'
  Runs out reads "N strains out". Model `OH.flower` (pure), inputs `ohInput`'s `fl`: today is Distru's bulk rows by
  `lab_state` (every bulk row carries Distru's testing flag, so the flag is ignored; PASSED is ready, PENDING or SUBMITTED
  passes `OH.TURN` days on, NOT_TESTED never passes by itself, FAILED is left out and said; a product named trim is not
  flower). **Bulk sales come off each trim** (his answer: in 2026 about 3,100 lb of bulk left from the grows on trim days
  and about 6 lb from the distro): a trim to come (`upcomingTrims`, TRIMY's estimate, each strain's part by its lights)
  lands at the distro, not passed, on its last day (one ending today, tomorrow) as lb x the grow's usual moved share, less
  what Metrc already moved from that site and room since the trim began. The share is went.to_distro / packaged flower
  over the grow's last 3 settled Metrc lots (first packaged at least 2 weeks ago, nothing left at the grow), from
  `B2.flow`, which On hand already reads. **On its landing day the share goes to the trim's strains the sheet plans to pack
  or test** (his answer): soonest job or testing day first (ties by lights), each up to what its jobs that can still use it
  need beyond what it already holds (a jar job only if it ends after the flower passes; a strain only tested: a usual job),
  never more than its own lights' part; the rest is "Other strains", which don't pass (no testing line names them). A
  strain's share passes `OH.TURN` days after the first testing line naming it on or after the trim, else `OH.LAG` (11)
  days after the trim (≈). Planned jar and pre-roll lines not counted yet take flower from their first day to their last
  (jars only passed flower; pre-rolls never-tested flower first, then flower waiting for its result, then passed): pounds
  on the sheet, else a usual counted jar line's flower (≈ 8.7 lb); one that gets under 90% is short (hard, amber, when it
  gets none or its need is the sheet's; soft, grey in its week card, when an estimated job got some: it may be sized to the
  lot). **Names that differ only by a space are one strain on this page** (his answer, `OH.fkey`, loose flower and packed
  rows both, shown as first written; every other page keeps them as written). Can't tell lists what it can't count:
  never-tested and failed flower, flower still at a grow (`left_grow_lb`: sold in bulk or moved, not known), trims with no
  estimate or no known share, and one line while the trim sheets or Metrc lots are still loading. On hand now also loads
  the trim sheets (`loadTrims`). These rules are Claude's assumptions apart from his three answers. No past days: the stock copy keeps only today's counts (a daily saved count would be a
  new table, applied from Gianni's computer if it reaches outside `pipeline_*`). Units and pounds only, never dollars.
  **Step 4: packaging parts** (Gianni, 2026-11-24, "Yes, start step 4", and his answers the same day: part counts may show
  on the page, never prices; parts on the way come from the supplier's Order Tracker, landing on the ship date plus the
  supplier's usual days; parts the supply tab can't place are left out and listed). A Packaging section under "All packed
  units": a row per unit type (3.5g jar, pouch, 5-pack and 1g pre-roll parts) with how many units the parts on the DISTRO
  SUPPLY tab can pack (TOTAL QTY, every site together), today and each week; it opens to each part and, for the strains
  planned to pack, their own labels. What one unit takes is `OH.PARTS` / `OH.SPARTS` (the tab's own row names): a jar takes
  a jar, a lid, a verification sticker, a 16th of a 16ct master case (or a 32nd of a 32ct), its insert, its strain's jar label
  (the "3.5g - Jar Label" rows, else "3.5g - Label") and a 16th of its case label; a pouch a budtender bag and a 2.1 x 1
  batch label; a 5-pack a pre-roll jar, a lid, 5 cones, a tenth of a case and insert, and its strain's 5pk label; a 1g a cone,
  a tenth of a case and insert, and its strain's 1g label. A strain's pre-labeled pre-roll jars ("Black Magic - 5pk -
  Preroll Jar", the last of an order no longer made) go first and stand for the jar and its label (`OH.PRE_FOR`). Not
  counted, said under Can't tell: the 1g tube, cap and seal, the jar's QR sticker, the 5-pack's second sticker and seal,
  1.5g pre-rolls (their parts aren't settled), how many pouches a budtender case pack holds, a planned strain with no label
  row. Planned packing (On hand's own planned lines, ≈ when estimated) takes one unit's parts on its day; a part with too
  few is short that day (Runs short, ≈ when it rests on an earlier estimate too). Orders: `ORD` (ORDER TRACKER PARSER
  block, pure) reads the tracker's CA tab (it downloads the whole tab, keeps only invoice, PO, words, status, ship and
  delivery dates, transport and quantity: never shows or caches the money), maps each open order's words to parts (jar
  bundles, 5-pack and 1g bundles, cones, master-case orders, strain label orders split by the strains they name, security
  labels as verification stickers; never the "x 5" of "0.7g x 5", a note in brackets, an AIO or QR label, seals, or a line
  for another state or "Ship to" somewhere else, which is listed), counts a split order's shipments (PO -1, -2) and not the
  whole as well, and lands them on the ship date plus the median days the supplier's delivered orders took for that
  transport (ocean 25, air 7, express 4 on 2026-11-24; 3 or more needed, else every transport's). An order still being
  made is ≈ and ships today at the earliest; one shipped past its usual day lands tomorrow (≈) until the day 9 in 10 are
  here by; past that (or past a delivery date) and not marked delivered, it lands tomorrow (≈) only when the supply tab
  holds less of one of its parts than it brings (so it can't be counted there yet), else it may already be counted and
  isn't added; both are listed, as are orders with no ship date or words it can't place. The tracker's address is pasted
  on the Admin page (China Order Tracker card, the CA tab's address with its gid), kept in `pipeline_order_source`
  (`supabase/pipeline-orders.sql`, via the deploy) and handed by `pipeline_order_tracker()` only to accounts that may open
  the pipeline, so pipeline.html never carries the id. That doesn't make the tracker private: the same id is in the
  public order-tracker.html. Other uses of parts (STIIIZY cases, mylars) aren't known, so only planned packing takes them.
  These rules are Claude's assumptions apart from his answers.
- **COGS page** (beta; Gianni, 2026-11-17: "can we have a page for COGS? Let's start with flower COGS for each facility
  ... track non-packaging costs over the grow cycle up to harvest and divide things like labor, utilities, rent ect over
  the number of rooms", "I want this to be a page on the production pipeline app"). `data-view="cogs"`, hidden until
  `cogs_can_view()` says yes. **Two sub-pages, Flower and Packaging** (Gianni, 2026-11-18: "I want cogs to have two sub pages
  Flower and Packaging"): a Flower | Packaging switch by the title; Flower has the grow buttons (All grows, the grows,
  Olympic), Packaging is the packaged units (`CG.fac` 'PACK'). Only the accounts in `cogs_viewers` (Gianni and Victoria, his choice) see the tab or can read
  the numbers. **The one page that shows dollars**; "Labor shows person-hours, never dollars" stands everywhere else.
  Its SQL (`supabase/cogs.sql`) and its job (`~/ar-automation/cogs-sync.mjs` with `lib/cogs-core.mjs`, 20 minutes after
  each financials update) are Gianni's: applied from his computer, owned by postgres, never by the deploy job. Never move
  the viewer list or the data into `pipeline_*` tables, never put a number in the page source, and never cache it in the
  browser. The page only draws the one row (`cogs_snapshot`); the method lives in cogs-core.mjs: each grow's own books
  (Slane = 23rd, Imperial = 15th, Filifera = 25th) plus Imperial's rent and utilities paid outside QuickBooks, with pay
  read from the payrolls themselves (below); left out: royalties, Scott's pay, interest, taxes, the books' tax depreciation, bought flower,
  packaging, testing, Nabis fees and distro pay. Every day a grow's costs are shared among its flower rooms by lights (his choice); a harvest
  carries its room's share from the day after the room's previous Metrc harvest to its own. 25th: power, water,
  cultivation pay and growing supplies count in full, shared costs at 3 rooms of 4, the distro counted as one more room
  (his choice). Rent, power and water, security and insurance are spread evenly at the last 12 closed months' average.
  Licenses and permits (Gianni, same day: "annual licensing fees like dcr and dcc renewal should be divided by 12 and split
  evenly over each harvest"): each payment counts a twelfth a month for the 12 months from its month (one in the books'
  first year also stands for the year before), shared equally by the rooms, not by lights. The three cultivation managers
  work for all three grows (Gianni: their pay is split "between each company by number of lights"): all of it is shared
  among the three grows by lights, day by day; never name anyone or anyone's pay in this repo (code, commits, notes); the page names people only from the private snapshot (below). Equipment and building work on the books (his choice, "Spread over useful life"): every
  addition to a grow's fixed-asset accounts counts a month at a time, equipment over 5 years, building work over 10 or
  to the end of the lease (23rd St: June 2028); packaging tools stay with the distro. Trim pay is its own column (his
  choice), charged to the trims by pounds (by payday, below). Per pound = (grow + trim) / bigs + littles on the trim sheets. Olympic shows
  what Filifera paid (bought, not grown). "High" (over 1.2 times the grow's middle finished harvest per pound) and "Low
  yield" (under 0.8 times its pounds per light) are amber tags. Each cost line of a harvest opens the accounts behind it
  and how the harvest's part was worked out (Gianni: "I'd like to be able to click on these rows"). Corrections found
  while costing packaging (same day): the harvest crew's bills follow where the crew worked by the shift app from July
  2026 (harvest shifts to that grow; packaging, Portal's void pouches and Olympic's harvests to no grow); 25th's
  Intercompany Labor Income isn't netted (that crew is paid in Distro Wages, left out); brand ambassadors' pay booked in
  Filifera's undepartmented Wages is selling, left out; distro staff paid through a grow company stay with the distro.
  **Pay by payday** (Gianni, 2026-11-18: "It might be better to pull the data from Gusto and the payroll app?", "the
  non-gusto trim pay from the payroll app should be down here"): QuickBooks' wage and payroll-tax accounts are Gusto's
  journal entries, so from each company's first Gusto payroll they are left out and pay is read from every processed Gusto
  payroll (`lib/cogs-pay.mjs`, private cache `data/cogs/pay-gusto.json`: per employee id only name, gross, employer taxes,
  benefits, hours and Gusto department) and from the payroll app's paydays (the old workbooks before it) through the cash
  book. Gusto departments make the groups (they tie to QuickBooks to the dollar): Cultivation / Cultivation Hourly / Salary
  are crew (the three managers apart), Trim are trimmers, Owner, Distro, Sales and BA are left out, no department is crew
  (25th: shared at 3 of 4, like its pay outside Gusto) unless Gianni has placed the person (2026-11-18: the job's private
  list in `~/ar-automation/lib/cogs-managers.mjs`, never named here; one at 15th is cultivator payroll, one at 25th is
  distro, out of flower and counted in full in packaged distro overhead). Each payday counts evenly over the days it paid for (Gusto's pay
  period; the app's hourly crew and salaried people the two weeks ending 5 days before payday), never the check date.
  This also moved 15th St's trimmers' Gusto pay, booked in Imperial's general Wages since February 2026, out of grow crew
  pay into trim. Trim (Gianni, same day: "they get paid about $100/lb not including taxes"): the piece rate, $100 a pound
  of bigs and littles (the app's August trim bills, when every grow had one, came to $96 to $98 a pound net), plus the
  employer's taxes on the trimmers' Gusto checks, each Gusto payroll's shared by every trim, at all grows, done in the days
  it paid for, by pounds (a payroll with no trim in its days looks a week either side, twice, never before the trim sheets
  begin); taxes for trim days after the newest Gusto trim payroll take the six weeks before's taxes a pound ("taxes
  estimated"). The payroll app's trim bills are not the cost: they reuse old names ("Filifera Trim 11/6"), so a bill can't
  say which grow it paid for, and since September 23rd St's trims have no trim bill in the app at all. A first try that
  pooled the bills by payday came to $67 to $88 a pound from September and $127 to $172 before August (the workbooks'
  trim figures hold Filifera crew rows), so do not go back to it. **The click-open boxes**
  (Gianni, same day: "all of these more-info bubbles are very messy"): each cost line opens one box, its amount, one
  sentence and one plain table: pay by payday (paid, the days, through Gusto, outside Gusto, this harvest; managers: all
  three grows, this grow's share), trim by pay period (trim pay of all grows, pounds trimmed then, this trim), bills
  booked in the month by account and month of the cycle, spread-evenly costs by the 12 months' total (bills month by month
  on a click), licenses by payment, equipment by purchase. **Cultivator payroll** (the line's name since 2026-11-18,
  Gianni: "grow crew pay, should be Cultivator payroll"; wages plus the employer's payroll taxes, Social Security, Medicare
  and unemployment, which Gusto charges on each person's first $7,000 of the year) and **Cultivation managers** open By
  person (Gianni, same day: "On click, I want these to show names"), each person's hours, wages, employer taxes and part of
  the harvest, or By payday. The names are in the `cogs_snapshot` row only, which only `cogs_viewers` can read; they never
  go in this repo, a commit or the page source. Under Cultivator payroll, Cultivation managers and Trim crew pay, a grey
  line shows the employer payroll taxes inside each and their cost a pound (Gianni, same day: "I'd like it to show that
  cost/lb number"; `cgTaxIn`). Only the taxes the payrolls actually charged count, on all three lines ("only the taxes we
  actually paid through gusto", "handle the same way as trim"): pay outside Gusto carries none, and none is added for it.
  **Packaging sub-page** (was the Packaged tab; his answers 2026-11-17): each Batch Label Sheet batch of jars (pouches inside), 5-packs and 1g from
  August 2026 carries flower at its source harvest's flower-page cost per pound by Metrc lineage (littles cost the same
  as bigs: "Same $/lb as bigs"; Olympic at the invoice price), the standard BOM at the lot price in use (private
  `~/ar-automation/lib/pack-bom.json`) with Mallen's noted, unbilled freight as its own line ("Count it now"), the crew's
  tracker hours through the run they were packed in at each day's real shift-app wages plus employer taxes, and $399 a
  lab sample. Distro overhead (its one-room-of-four share of 25th's shared costs, the distro departments' pay less the
  crew already charged, packaging equipment) is its own line per unit, spread by crew hours ("Its own line per unit").
  Engine `lib/cogs-pack.mjs` in the same job. No revenue or profit yet.
- **Strain names:** Jungle Juice is Antidote. M8, Voodoo and Medusa stay separate, except on the
  trim sheets, where M8 and Medusa mean Voodoo.
- **The app and the sheet stay interchangeable during the move** (Gianni, 2026-11-10: "I want them
  to feel like they can use this or the sheet until they're comfortable only using this"). For the
  production sheet (DISTRO PIPELINE and the supply tabs) that means what the app writes into the
  sheet looks as if Victoria typed it, and changes made in the sheet show in the app within minutes.
  The Delivery/Visit schedule is the BA app's own schedule; its app-made tasks live in the app, as
  they always have.
- **The Week tab is called "Production schedule"** ("Production" on phones). Its key is still
  `week` (`data-view="week"`, `#view=week` links, the CSS and the script); change only the words.
- **Lane buttons** (beta, behind `?beta`): a row of small solid buttons in the schedule's toolbar,
  one per lane in board order and the sheet's fills: Who's on, Harvest, Trim, Jars, Pre-rolls,
  Testing, Nabis & orders, Supplies & other, plus All. None pressed shows everything; pressing some
  shows only those lanes on the week board, the day panel, the phone's day view and the month. The
  week strip, the urgent bar and the sentence above the board still count everything. The choice
  lives in the address (`&lanes=jars,prerolls`), never in the sheet. These are not the removed
  highlight-a-name chips.
- **Month view** (beta): a Week | Month toggle in the toolbar (Day | Week | Month on phones), drawn
  by the script (`data-wkmode`), not a page of its own. One row per week, Monday first, each row the
  board's own week model, so a run that crosses Sunday continues on the next row. A click opens only
  the item clicked; a day's header opens the whole day; the week strip offers "Show this week on the
  board". Rows cap at about 6 tracks, then "+N more" per day (supplies hidden first). Phones get a
  compact grid with a thin stripe per kind of work. Address: `&mode=month&month=YYYY-MM`. The
  removed-on-purpose list applies here too.
- **Delivery/Visit schedule tab** (beta, right of Production schedule): the BA app's CA schedule
  shown inside the pipeline. Its code lives in `ba/` and is Gianni's, not Victoria's; the pipeline
  side only hosts it. The frame opens `ba/index.html?embed=schedule&board=CA` (same site, same
  sign-in), sits in a fixed box outside `<main>`, loads in the background after the board draws when
  `schedule_states()` lists CA, and is never moved. Messages, each side checking the origin and the
  other window: the frame sends `{source:'ba-schedule', status:'loading'|'ready'|'signed-out'|
  'no-access'|'error', board:'CA', message?}`; the page sends `{source:'pipeline', type:'show'}`
  when the tab opens and `{source:'pipeline', type:'refresh'}` for Refresh. The frame shows only
  after it has answered; with no answer in 12 seconds (an old BA build) the page drops it and offers
  a link to the BA app, so the whole BA app never shows inside the pipeline.

## Crew hours page

- **File:** `crew-hours.html` (one self-contained page), opened from the Timesheet app's Crew hours button
  (`timesheets.html`, shown only to accounts `crew_me()` lets in). Same Supabase project and sign-in.
- **What it is** (Gianni, 2026-11-28): the deleaf crew's hours that aren't on Gusto (Norma's Team crew pay), entered
  by Diana from photos of the sign-in sheets (read by the `read-timesheet` function, the CA tracker's reader), submitted
  once a pay period and approved by Gianni. Diana and Norma enter (Norma since 2026-11-28, Gianni: "norma can fix too")
  and only Gianni approves (`crew_hours_access`; Norma's row was added from Gianni's Mac).
- **Data:** the lines are `distro_shifts` rows, the CA tracker's own table (`labor-calculator.html`), so they show
  there at once; `entered_via = 'crew-hours'`. `supabase/crew-hours.sql` (applied from Gianni's Mac with
  `node ~/claude-sql/run-sql-ca.mjs`, never by the Pipeline deploy) adds the access list, `crew_submissions` (one row
  per pay period: submitted, approved; no row = open), a lock (`crew_lock_guard`: once a period is submitted its crew
  rows change only through Gianni or server jobs), and the RPCs. Norma's Team on the tracker's Combined page says
  where its period stands, on the page and in every copy and print.
- **Emails** (`supabase/functions/crew-hours-notify`, deployed with `--no-verify-jwt`; cron `crew-hours-reminders` every
  half hour): Diana on the pay period's last Friday from 6:30 pm ("submit all hours by Saturday 11 am"), then Saturday
  and Sunday from 11 am only if it still isn't submitted; Gianni the moment she submits. Gmail SMTP with the BA app's
  account; callers prove themselves with the `crew_notify_secret` in Vault.
- **In the Timesheet app** (2026-11-28, Gianni: "I want to give them a way to check everyone's hours easily in one place",
  "norma/diana view only"): the crew lines show in the saved views listed in `crew_board_views` (one view; set from
  Gianni's Mac, never in this repo), read through `crew_board()` (`supabase/crew-hours-board.sql`, hours only, no pay),
  beside the Gusto rows and never mixed into them: their own dashed cards with a Not on Gusto pill and their own totals,
  no flags, OT or Edit, a bar above the board with each pay period's state, and Fix (Crew hours on that period) only
  while that sign-in may still change it there.
  **The crew who go on Gusto join those views by themselves** (Gianni, 2026-12-01: "these people should automatically be
  added to this view when they are added to gusto"): `supabase/crew-view-auto.sql` (applied from Gianni's Mac) adds, as a
  person, every active Gusto person whose name (or alias) is an active crew roster person's, after each Gusto copy and
  roster change. Add-only; an admin removes people on the Timesheet app's view editor.
- **Names the reader misreads** (2026-11-30): a line whose name isn't on the roster shows "Did you mean" buttons, the
  closest active roster names (`CM.rosterSuggest`: letters in common, either way round and aliases); a tap picks that
  person, as picking the name in the box does. An uploaded sign-in sheet is deleaf work (Gianni, same day).
- **Days paid by Gusto off-cycle** (Gianni, 2026-12-02: "make sure it shows up on the timsheet app too", of a crew member's
  two missed days paid on a Gusto correction payroll). A CA board line whose `source_id` starts `gusto-missed:` is a day
  someone worked that no payroll paid, paid later on a Gusto off-cycle payroll; Gusto's time tracking never has that day.
  Such lines reach the Timesheet app through `crew_board_missed()` (`supabase/crew-board-missed.sql`, applied from Gianni's
  Mac with `node ~/claude-sql/run-sql-ca.mjs`, never by the Pipeline deploy; `supabase/crew-board-missed-verify.sql` rolls
  back and every row must say pass). Whose line it is: the ONE CA Gusto person (active or not) whose name is the line's
  roster person's name or alias, by `crew_view_autofill`'s rule; none or several: no company, admins only. Who sees it: the
  ts_days rule (`ts_can_view`), so wherever that person's Gusto days show (views, Everyone, managers' pages, previews).
  Hours only: never rate, total, roster or source ids; a note with a $ figure comes back empty. Drawn as its own dashed
  card with a solid "Paid by Gusto off-cycle" pill (`C.missedLine`, the `gm*` renderers): site and work, in and out, unpaid
  break, hours, the board's note and the check date (the paid-with pay period's last day plus 5); never in the Gusto rows,
  their totals, flags, OT, Edit, Move, + Add time or the CSV. A bar above the board names such days in any tab that shows
  the person while the check date is at most 14 days past or still ahead ("... Tue Nov 3 and Wed Nov 4, 16.92 h, check
  Wed, Dec 9 · Show"). A day Gusto's time tracking also has says "check it isn't paid twice". Never turn these lines into
  crew lines (Norma's team, or a `source_id` without "gusto-"): they would join the crew pay totals, the submission and
  the lock. The payroll app (~/payroll, local) places the off-cycle check itself as a one-off line on its run.
- **Pay, and By location** (Gianni, 2026-12-04: "We should probably add pay to this page and an ability to sort by location",
  then "yes" to Diana and Norma seeing it too): everyone on the crew hours access list (`crew_hours_access`, enter or approve,
  Google sign-in) sees each line's Pay, the pay of each day or site heading and the period's pay in the top box, read from
  `crew_hours_pay()` (`supabase/crew-hours-pay.sql`, applied from Gianni's Mac, verify rolls back), the tracker's own
  `distro_shifts.total`; a heading or total with a line whose pay isn't known says so, never a short figure. The reminder
  emails carry people and hours only. "By day | By location" on Lines this pay period (for the visit) groups by site in the
  page's own order, days inside. **Facility bubbles** (Gianni, same day: "can you give facility bubbles like the packaging
  app so i can select all or multiple"): under that title, All and a bubble per facility the period's lines are at (the
  tracker's Companies chips, By location's sites; shown at 2 or more, or while one is off), each on until pressed off, for the
  visit only (`S.sitesOff`); the list, its headings and a "Showing N of M lines" line cover the facilities on, but the top
  box, Submit and Approve stay the whole period, and saving a sheet turns its facility back on.
- **Rules:** pay only for the crew hours list (above); a person Gusto pays that day (the roster's
  Gusto date, or their Gusto name on the day) is never saved as crew; an unreadable lunch is never saved as 0; a day of
  a period already submitted pays with the open one ("missed, paid here"). Every pick-list is typable.

## Cultivation app

- **File:** `cultivation.html` (one self-contained page).
- **Live:** https://claude759.github.io/salt-flat/cultivation.html (beta: not on the app list until Gianni says so).
- **One room first** (Gianni, 2026-11-24: "start with a single room from a single company ... Let's start with filifera
  room 1"): 25th Room 1 (Filifera, Metrc "Flower 1") was switched on first (`cult_rooms.active`); 25th Rooms 2 and 3
  followed on 2026-11-25 (Gianni: "Yes, switch them on"; `~/claude-sql/pending/cult-switch-on-f2-f3.sql`), and the other
  9 rooms (23rd Rooms 1-3, 15th Rooms A, B and the 6 Lighter, Olympic Rooms 1-3) on 2026-11-27 (Gianni: "can we also add
  all the other facilities and rooms the same way we did 25th?"; `cult-switch-on-all.sql`). With one room switched on the page opens straight into it; with more, the
  plain address opens the Overview.
- **Merging later:** the current cultivation app is Antonio's Lovable project "Cultivation Command" (Gianni: "Once we have
  something working, we'll probably want to merge it into this app"). Keep the feeds in database tables and the room
  logic in the pure CULT MODEL block, so both can move.
- **What it is:** the flower rooms of the four grows (23rd St, 25th St, 15th St, Olympic), one page per room, replacing
  the [Location] Room # tabs of the cultivation sheet: day of flower, flip and harvest dates, a room map traced from the
  premises / lighting diagrams with Metrc's plants placed on their zones, the task calendar with ticks, the weekly
  environment targets, and what Metrc holds in the room.
- **Who changes it:** Gianni, through his Claude. Its check: `node tests/cult-check.mjs`.
- **Data** (`supabase/cultivation.sql`; not `pipeline_*` tables, so it is applied from Gianni's Mac with
  `node ~/claude-sql/run-sql-ca.mjs supabase/cultivation.sql`, never by the Pipeline deploy):
  - `cult_rooms` (a row per flower room: site, Metrc license and location, harvest day, typed flip date, weekly targets,
    task calendar, map), `cult_zones` (strain, lights and what it is grown for, per table), `cult_task_done` and
    `cult_strain_codes`. Any Wizard Trees account can open the page and change anything on it (`is_staff()`; no roles
    yet, below), only through the `cult_*` functions.
  - `cult_metrc_plants` and `cult_metrc_meta`: Metrc's flowering plants per license, location, strain and flowering day,
    plus what was harvested or destroyed in the last 120 days (by that day, and again as `left` by the day those plants
    went into flower, so a harvest never moves a crop's flip). Written every 3 hours by
    `~/ar-automation/cult-metrc-sync.mjs` (launchd `com.wizardtrees.cult-metrc`; read-only, the shared Metrc lock and
    monthly ledger) through the token-gated `cult_metrc_save()`; each send replaces that license's rows. Metrc lists
    plants only by LastModified window, so the job keeps its own copy of every plant (`data/cult/`), with each plant's
    planted day and batch since 2026-11-24 (the plants stored before then took them once from two saved Metrc reads,
    `--fill`, in `data/cult/raw/`; most older harvested plants at 23rd, 15th and Olympic have none).
  - `cult_metrc_batches`: the plants of each room by flowering day and Metrc plant batch, with the batch's strain, planted
    day and plants in flower, harvested or destroyed (400 days back), from the same job through the token-gated
    `cult_metrc_batches_save()`, a separate call so a failed batch send never stops the plant rows. A run's clone cut
    comes from these.
  - `cult_runs` (runs planned on the page, written only through `cult_run_save()` / `cult_run_delete()`, deleted rows
    kept) and `cult_rooms.turnover_days` (1 to 3, set through `cult_room_set()`).
  - `cult_metrc_veg` and `cult_metrc_veg_meta` (`supabase/cult-veg.sql`, applied from Gianni's Mac): what each license has
    in veg now, by Metrc location, kind ('clones': active plant batches, counted untagged; 'plants': tagged plants still in
    veg), strain and planted day. Written every 3 hours by `~/ar-automation/cult-veg-sync.mjs` (run by cult-metrc-sync.sh
    after the plant job; its own store `data/cult/veg-store.json` and windows, backfill 120 days, tests
    `test-cult-veg.mjs`) through the token-gated `cult_metrc_veg_save()`. A tagged veg plant counts until the plant job
    has a newer copy of it (in flower, harvested or destroyed). Mothers are flowering plants in a mom location, so they
    come from `cult_metrc_plants`.
  - Each room's harvests and trims come through `cult_room_history(p_room)` (end of `supabase/cultivation.sql`, owned by
    postgres): the room's Metrc harvests from `pipeline_harvests` (the pipeline's 3-hourly copy) and its trim sheet lines
    from `pipeline_trims` (hourly), plus what places lines (Olympic's other lines, lines that name the room, the license's
    other rooms' harvest days and strain numbers). Weights in grams for any Wizard Trees sign-in; never buyers, packages
    or money. The pipeline tables themselves stay pipeline-only.
  - `cult_growlink_now`, `cult_growlink_log` and `cult_growlink_meta` (`supabase/cult-growlink.sql`, applied the same
    way): each room's newest Growlink readings, light schedule, set points and Growlink's own alerts; its averages at
    every run, kept 35 days; when the job last ran and what went wrong. Written every 5 minutes by
    `~/ar-automation/cult-growlink-sync.mjs` (launchd `com.wizardtrees.cult-growlink`, tests `test-cult-growlink.mjs`)
    through the token-gated `cult_growlink_save()`, which files each Growlink room under the app room of the same name
    ("25th Room 1"), else under the place of that Growlink name (`cult_places`: 23rd Veg, Olympic's veg room and its two dry
    rooms; below); the rest ("Olympic room 4", being built) are listed as unmatched. No Growlink ids are stored.
  - `cult_substrate_now`, `cult_substrate_log` and `cult_substrate_meta` (`supabase/cult-substrate.sql`, applied the same
    way, 2026-12-03): each room's AROYA (25th St, Olympic) or Grodan GroSens (15th St) probes, the room's averages at every
    run (dead probes left out), kept 35 days, and each system's last run. Written only through the token-gated
    `cult_substrate_save(p_token, p_source, p_rooms, p_note)` and, for the past, `cult_substrate_log_save(p_token,
    p_source, p_rows)` (only into rooms that system's live save files) by `~/ar-automation/cult-substrate-sync.mjs`
    (launchd `com.wizardtrees.cult-substrate`, every 5 minutes, tests `test-cult-substrate.mjs`, read-only client
    `lib/aroya.mjs`; live since 2026-12-04 for Olympic Rooms 1-3). The job files each system's room under an app room by
    facility and room name (`ROOM_MAP` in the job), so no AROYA or Grodan ids are stored; a run never touches the other
    system's rooms.
  - The seed (rooms, targets, tasks and zones from the sheet's room tabs, strain names from its GENETICS 3.0 tab) and the
    traced maps live in `~/claude-sql/pending/cult-seed.sql` and `cult-layouts.sql`, never in this repo: no floor plans,
    emails or tokens in the public repo or page.

### Decisions already made (add new ones here)

- **Metrc numbers strains at 23rd, 15th and Olympic** (2504 = Zangbanger). Names come from the sheet's GENETICS 3.0 list
  (source `sheet`); anyone can name or rename a number in the app (`confirmed`). 25th uses names in Metrc.
- **Metrc has no zones.** Sublocations are switched off at all four licenses (checked 2026-11-24). A plant's zone is its
  strain's zone as set in the app; a strain on two zones is split by their lights.
- **Zones are remappable** (Gianni, 2026-11-24: "I'm not actually sure about Zones. Let's make the zones remappable"):
  Arrange zones on the room map sets which zone each table holds (`layout.tables[i].zone`, 0 = none; with none set,
  zone n is table n). Tables are lettered (A, B, C ...) while arranging; a zone sits on one table (picking a taken zone
  swaps the two; the database refuses a zone on two tables).
- **Zones count left to right from the main entrance** (a grower who runs the rooms, relayed by Gianni 2026-11-24: "All
  the flower room, I run them the same so main entrance I always count tables from left to right"). Each room's map
  stores its tables in that order (`layout.tables`, `n` = 1, 2 ...; `layout.zones_from`), so zone n is table n and table
  A is zone 1: stand in the main entrance facing in, and zone 1 is the table furthest to your left. Done 2026-11-24 for
  25th Rooms 1-3, 15th Rooms A, B (its 4 x 8 back table comes last, with no zone) and C, and 23rd Rooms 1-2, each checked
  by two independent passes against the diagrams; in 25th Room 1 zone 1 is the bottom (south) row and zone 4 the top.
  Not done: 23rd Room 3 has three doors and none is plainly the main one (ask which door the crew counts from), and
  Olympic keeps the drawing's order (Rooms 1-2 already match; Room 3 would flip if its crew counts the same way). A map
  traced later stores its tables the same way. Arrange zones still overrides it.
- **"In Metrc as"** (`cult_zones.metrc_strain`): when Metrc records a zone's plants under another strain, the zone names
  that Metrc strain and takes its plants under its own name (Gianni, 2026-11-24: 25th Room 1's 81 "Cream" plants are zone
  1's Pool Party and King Tide 23, split between them by lights). The fix in Metrc is the crew's; the app only reads it.
- **Flip date.** A crop is every day plants went into flower in the room (in flower now, or harvested since), cut where
  more than 3 weeks pass with none; Metrc's flip is the crop's first day that moved at least 10% of it. The date typed in
  the app (seeded from the sheet) wins while it is within 3 weeks of Metrc's. Further off: before it, it is from an
  earlier cycle; after it, it is the next cycle's flip, used once Metrc has nothing left in flower there. Day N is
  flip + N - 1 (the sheet's count); harvest is day `harvest_day` (63, 58 or 56 by room); environment week k is days
  7k-6 to 7k. A harvested room shows Harvested for 3 weeks (trim and the last tasks), then Empty.
- **Room maps** are in feet, as drawn: 23rd from the 12/5/25 premises and lighting diagram, Olympic from lighting sheet
  E4.12 (11/10/26, each fixture LED or HPS), 15th from the 10/30/26 premises diagram, 25th from the 10/30/26 approved
  diagram's canopy notes (its tables are not drawn, so they are placed to scale). Dots are Metrc's plants on their zone.
- **Parity with Cultivation Command** (Gianni, 2026-11-24: "we need to make sure every Room pages has all the functionality
  of the loveable app"; its code was read, never run). A 5-step plan; step 1 shipped 11/24: a progress bar and Next line,
  Coming up (Today / 7 / 30 days from the room's calendar, remembered on the device), Needs attention (tasks not ticked
  in the last 7 days, days empty after a harvest with no next flip, a table given more lights than it has, the room's
  warnings), lights per table (the diagram's fixtures, else typed under Arrange zones), `&zone=N` links, and Print door
  sheet (dates, map, zones with their table, weekly targets, the task calendar with tick boxes, note lines) with weekly
  runoff log pages (each day x zone, blank columns), like its flower run sheet. Strain names print as the page shows them.
  Step 2 shipped 11/24: tick tasks, skip them, add a note or move one to another day (`cult_task_done.status` open /
  done / skipped, `note`, `moved_to`), add one-off tasks (`cult_room_tasks`) and log runoff (`cult_runoff`: day, zone,
  cup ml, feed pH and EC, tray ml, runoff pH and EC; runoff % = tray / cup, worked out by the database; no future days),
  and room notes (`cult_rooms.notes`). Step 3 shipped 11/24: the Harvests panel (below). Step 4 shipped 11/24: runs
  (below). Step 5 (veg and dry rooms, labels) waits on Gianni's answers.
- **Facilities and permissions per person** (Gianni, 2026-12-02: "we should be able to add someone as a non-admin and give
  them specific privleges and assign them to a specific facility so they can only see that stuff", then "Yes, build it" to
  the mockup; it replaced "No roles yet" of 2026-11-24). Admins (the BA app's admins of every region and `cult_admins`) see
  and do everything. Anyone else needs a `cult_access` row: the facilities they see (one or more) and what they may do there:
  Check off tasks and checklists (`can_work`: ticks, notes, moves, one-off tasks, runoff, the crew questions), Change room
  setup (`can_setup`, which includes checking off: targets, task calendar, zones, map, dates, runs, veg schedule, strain
  names), Edit checklists (`can_lists`: the shared opening and closing templates, and reopening), See Trim Yields
  (`can_yields`: the page only; room pages still show their own harvests). **A login with neither can't open the app** (the
  gate says to ask an admin); it shows on People once it has opened the app, with "No access". Set with Admin or Pick what
  they can do when adding someone, and Change access on each row (`cult_people_access`, any admin; never your own admin or
  the BA app's admins). **The database keeps everyone to their facilities**: each table's read policy
  (`cult_my_sites`, `cult_my_rooms`, `cult_my_licenses`, asked once a query as `(select ...)::text[]`), `cult_room_history`'s
  room check, and `cult_scope_guard` triggers on every table the page writes ("That room or facility isn't one of yours"; jobs
  and admins aren't checked). Permissions: `cult_may`, `cult_can_work` / `cult_can_edit` / `cult_can_lists` /
  `cult_can_yields`. The page reloads an open page when the person's access changes (`cult_acc_sig`, the minute check).
  Overview's facility buttons, Checklists' and the Veg pages show only their facilities; Trim Yields hides without its
  permission; Add a task's Every cycle needs room setup. Tested with a rolled-back run as a 25th-only user (sees 3 rooms;
  saves elsewhere refused), an unlisted login (nothing) and an admin (12 rooms).
  **Hourly growers** (Gianni, 2026-12-02, to get them submitting the closing checklist: "Overview for their facility, tasks,
  checklists, alerts (just for their facility and only if it applies to them, like the new run thing is only for admins)",
  plus room pages and the Notes page): their facility and Check off tasks and checklists only (no setup, checklist editing
  or Trim Yields). Room setup items (the next run's strains, an empty room's next flip, tables over their lights, Metrc
  strains on no zone, the runs' line-up, a harvest not on the trim sheets, a run Metrc doesn't match) go only to people who can set up rooms
  (`setupMine`, `appliesTo`, on Alerts, its count and each room's Needs attention; the Strains panel's next-run prompt too);
  task reminders, Growlink and the crew's questions go to everyone the facility is theirs. Each grower signs in with a
  Wizard Trees email; three had none and got Workspace accounts the same day (their welcome drafts left for Gianni to send).
  **Veg alerts only** (Gianni, 2026-12-02, of Nick and Liz: "They should see everything accept the people page and they
  should only see veg related alerts"): Alerts: All | Veg only in People's access editor (`cult_access.veg_alerts`, read
  through `cult_veg_alerts()`, never true for an admin). Such a person's Alerts, its count and each room's Needs attention
  list only veg work (`vegAlerts`): the veg schedule's tasks and the room calendars' clone and transplant tasks not marked
  complete (`CM.vegTask`: words starting CUT, or naming clones, transplant, moms or veg; both follow use), and the crew
  questions marked veg (`cult_questions.veg`: mark a question veg when adding one about clones, moms or the veg rooms);
  never Growlink, the next run's strains or other room setup items (`setupMine` is false for them).
- **Runoff out of range** (Raul, by text to Gianni, 2026-12-03: "when the EC is too high above 9 our meter shows OR ... can there
  be something like your run off EC is too high needs flushing and when PH is low or high it says the same. EC we want to keep
  between 3 - 7 and PH 5.8 to 6.0"; Gianni: "Can we implement this. Should be both an email and an alert/task that needs to be
  marked completed"). The range is one row for every room (`cult_runoff_range`: runoff EC 3 to 7, runoff pH 5.8 to 6.0; an admin
  changes it with Change on the runoff form, `cult_runoff_range_set`). The form's Runoff EC box has an **OR** button (the meter
  over range; the number pad has no letters), saved as `runoff_ec_over` with no number and shown as OR. As a line is typed, and
  on logged lines, it says what is wrong (`CM.runoffIssues`: EC over the range or OR "needs flushing", EC under it "is low", pH
  "is high" or "is low"), and the log marks those numbers amber. When such a reading is saved, a database trigger
  (`cult_runoff_flag_tg`, `supabase/cult-runoff-range.sql`, applied from Gianni's Mac) makes one task for the room on that day
  ("Flush zone 3: runoff EC 8.2 is too high (keep 3 to 7)", created by 'runoff check', `CM.RO_BY`): it is on the room's Tasks and
  the Overview with Mark complete, and on Alerts and Needs attention from that day until it is marked complete or started
  (`flush` on the alert; it never waits on a facility's task use). Removing the reading takes its untouched task with it. Each
  thing wrong is a `cult_runoff_flags` row; every 5 minutes cron (`cult_runoff_flag_check`) has cult-notify's 'runoff' job email a
  room's new ones for a day in one email, once: to the room's facility's growers (`to_growers`), copying `cult_runoff_recipients`
  (Raul; Gianni, same day: "raul needs to be cc'd on these and the growers at the specific facility"; set from his Mac). Emails
  are on from 2026-12-03 (`cult_runoff_range.emails_from`; null: off).
- **Grower view** (Gianni, 2026-12-02: "Just for me, Up at the top I need a F Grower View, Sl Grower View, ect so I can see what
  the cultivators see when they log in"). The logins in `cult_preview_ok` (his; set from his Mac, never in this repo) get
  Grower view: F, Sl, I, O at the top. A press asks `cult_preview_set` to show him that facility as a grower with Check off
  tasks and checklists sees it: while `cult_preview` holds his row (8 hours at most), `cult_preview_site()` makes `cult_may`
  give only 'view', `cult_my_sites` that facility and `cult_is_admin` false, so the read policies keep him there and every
  save is refused; `cult_whoami` still says he may check off (`work`), so the page shows a grower's buttons, and `gvGuard`
  stops the page's saves with the reason. A blue line under the top bar names the facility, with Exit; each switch opens the
  page again.
- **Sign-in: a Wizard Trees email and password, the BA app's logins** (Gianni, 2026-12-01: "It's probably time to set up
  a sign in system (same as BA app with a username[wizardtrees.com email] and password)"; it replaced the Google button).
  `signInWithPassword` on the same project as the BA app (auth.users, public.profiles), so anyone with a BA app password
  signs in with it; what they see and do is set per person on People (below; until 2026-12-02 any @wizardtrees.com login
  could open it). Admins are the BA app's admins of every
  region plus this app's own (`cult_admins`, by email: the Admin box when adding someone, Make admin / Remove admin on People,
  any admin, never your own; Gianni, 2026-12-02: Antonio, Scott, Victoria and Raul "All with full admin access"; `cult_admin_of`,
  `cult_is_admin`, which cult-account also asks as the caller). A People row's status is about this app only: "Opened the
  app <when>" (`cult_seen`), else "Invited <when> · hasn't opened it yet", then its open sign-ins and the newest sign-out or
  restore (Gianni, same day: "this looks weird" of a sign-in to another app beside "still on a temporary password"). Every
  invite email copies the addresses in `cult_invite_cc` (Gianni, same day: "when an invite to a user is sent I should be
  cc'd"; set from his Mac, never in this repo); so do reset and Restore login emails (Gianni, 2026-12-02, of Misty's reset: "i should be cced on it"). Someone on a temporary password
  (`profiles.must_change_password`, from `cult_whoami`'s `must_change`) chooses their own before the page opens
  (`cult_password_changed`). **People** (`#people`, a top-bar button for admins only: the BA app's admins of every region,
  `cult_is_admin`): Add a person (name and @wizardtrees.com email) through the `cult-account` edge function
  (`supabase/functions/cult-account/`, deployed from the repo root with the gateway's sign-in check on): no login gets one
  with a temporary password ("wt-" and 6 characters, the BA app's), marked `non_ba` (the BA app's trigger makes every new
  login a BA profile); a Google-only login gets a temporary password; a login that already has a password keeps it and is
  told to use it. Each is emailed (the BA app's Gmail) and the temporary password shows once on the page; Reset password
  gives a new one. `cult_people` lists who was added, with their last sign-in. No self-service password reset, as in the
  BA app: an admin resets it.
  **Its own stored sign-in** (`storageKey: 'wt-cultivation-auth'`, 2026-12-02, Gianni: signing into the timesheet app, and the
  production pipeline app, signed him out of this one): the apps on claude759.github.io share one stored Supabase sign-in by
  default, and every sign-in clears it first, which each open app takes as a sign-out (so they knocked each other out). This
  app keeps its own; the others still share theirs. Signing out here no longer signs the others out on this browser.
- **Timesheets page** (Gianni, 2026-12-03: "add a timesheets page at the top, just view me, raul, scott, victoria, antonio, liz,
  nick so raul doesn't have to log into a separate app just to check/fix the timesheets"; asked whether to keep the Timesheet
  app's Google-only sign-in there: "Use app sign-in"; the rules below had an independent security review). A Timesheets
  button in the top bar (`#timesheets`) opens the Timesheet app (`timesheets.html?app=cult`) in a frame under the top bar,
  kept for the visit and following the bar's height, on this app's sign-in: that mode uses this app's stored session
  (`storageKey 'wt-cultivation-auth'`, refreshed by this page; both pages load supabase-js 2.117.3 pinned), never shows Google
  sign-in, Sign out, Crew hours or Add to Home Screen, and refuses to run inside another site's page. Outside `?app=cult` the
  Timesheet app still opens only on a Google sign-in. The server side is `supabase/ts-app-signin.sql` (applied from Gianni's
  Mac, never by the deploy): `ts_my_email()` also takes a password sign-in when the person's `ts_access` row is marked
  `app_signin` and this app counts the session (`cult_can_view`: still open, not removed, may open the app), so Sign out
  everywhere, Remove access and Delete login on People end it too. Admin (who sees what) and Crew hours (enter, approve) stay
  Google-only (`ts_google_email`), so a password someone set can at most see and fix that person's hours; Gianni's own
  Cultivation sign-in sees every CA hour through a `*`/`*` grant, like Victoria's. **This app's People page never sets or
  takes away the password of anyone with Timesheet access (any `ts_access` row, switched on or not, active or not) or of any
  admin** (the BA app's of any region, whose admins set passwords there, or this app's `cult_admins`): Add and Reset password
  refuse them ("only the BA app can set their password. Ask Gianni"), Delete login won't delete them, and Restore login brings
  one protected since its delete back with no password (`cult-account`'s `keepPassword`, by the address typed and the login's
  own; a failed read refuses). These are Claude's rules after independent reviews before the switch-on (2026-12-03; Gianni:
  "Yes, deploy the fix and switch Timesheets on"), which found a Cultivation admin could otherwise take over a BA-app admin (Add
  or Reset password) and from there reset a timesheet login in the BA app. With them: Restore login lifts only a delete made
  here (`cult_deleted`, written before the ban, once, taken back only when a fresh read proves the ban didn't take, and
  claimed by Restore first so two Restores can't both go on), Delete login takes only someone added or given access on People
  (not someone who only opened the page: Delete then Restore would hand their new password to the admin), Add keeps a password an admin set (`cult_login_has_password`,
  service-only: a password set by an admin adds no email identity) and says truly what to sign in with, and Reset password
  isn't offered on an admin's row. A universal BA-app admin can still set any password (the trade-off he chose). The real off
  switches: the Timesheet Admin page's Active (Google), or `app_signin` false from Gianni's Mac. Mark only a login that
  exists and whose password the person set. The button shows when `ts_me` answers active (not in Grower view; asked again on
  Refresh and the poll if that failed). Marked since 2026-12-03 (Gianni: "Yes, deploy it", once `cult-account` version 9 was
  live and matched the repo): Gianni, Raul, Victoria. Scott, Antonio, Liz and Nick have no Timesheet access yet. Not done (his call): People can still set the password of other non-admin logins (BAs, office
  staff, people with other apps' access) and demote another Cultivation admin first; limiting its password actions to
  growers' logins would close that (offered 2026-12-03; Gianni: "Not now").
- **Signing people out and Remove access** (Gianni, 2026-12-02: "I need to be able to log other users out. I don't want
  them to have to sign in over and over again on the same device, but I also need to be able to log them out", then "Yes,
  plus Remove access"). A sign-in lasts until it is signed out (the project sets no session time limit). People lists the
  people added, everyone who has opened the app (`cult_seen`, kept by `cult_whoami` and the minute check at most every 10
  minutes) and everyone removed, each with their open sign-ins and the newest sign-out, removal or restore
  (`cult_people_log`). Sign-ins shows a person's 25 used most lately by device (`cult_people_sessions`, the user agent named
  by `CM.device`); Sign out ends one and Sign out everywhere ends them all (`cult_people_signout` deletes their
  `auth.sessions` rows: never the admin's own sign-in on this device, and a login with more than 2,000 open is a server
  job's and refused). That ends the login, so it also signs them out of the other Wizard Trees apps on those devices; they
  can sign in again with their password. Remove access (`cult_removed`, `cult_people_remove` / `cult_people_restore`;
  never yourself or an admin, admins are set in the BA app) shuts someone out of this app only until restored, and
  cult-account won't add or reset them meanwhile. Every read and save needs the caller's sign-in still open and not
  removed (`cult_can_view`: `cult_session_live`, evaluated once a query), and the page asks `cult_session_state` every
  minute and as it comes to the front, so it shows the sign-in again ("You were signed out") or says their access was
  removed within a minute.
  **Delete login** (Gianni, 2026-12-02: "a delete user option as well, that signs them out and deletes there login
  credentials so they can't get back in"; then "Let them delete too"): any admin of this app, never yourself or an admin (the
  BA app's of any region, or this app's), nor anyone with Timesheet access, and only someone added or given access on People.
  cult-account records
  the delete (`cult_deleted`), then bans the login, gives it a password nobody knows and ends its sign-ins, so it can't sign in
  to any Wizard Trees app (BA app included); the account and its history stay (shown "Login deleted"), since deleting the
  account itself would delete its history in the BA app. Restore login lifts only a delete made here and emails a new
  temporary password (someone given timesheet access or made an admin since comes back with no password: the BA app sets
  one); Add and Reset password refuse a deleted login until then, and Delete login refuses one already deleted.
- **Room pages read in one screen** (Gianni, 2026-11-24: "Yes, tidy it", to folding the panels down so a room page reads
  in one screen; then the runs layout, below). Needs attention never folds, and a press on an item opens what it is about
  (the task's row, the crop's trim report, the zones, the map, the flip date, the Growlink tile it names, the runs). Tasks
  opens on what is late and the Today / 7 days / 30 days range, with ticks (Coming up merged in; the cycle's earlier and
  later tasks behind a line each). Growlink's live tiles sit at the top, never folded (Growlink's own rule, below). Tasks
  and the map stay open; Room notes, Environment targets (this week's plan), Runoff log, Strains and Harvests fold to one
  live line each. A press on a panel's title bar folds or opens it with no redraw, remembered on the device
  (`cult.fold`); a zone link, a Needs attention item or an open form opens its panel for that visit only. Laptops, top
  to bottom: the Now box with Growlink's tiles under it on the left and the room map on the right, then the room
  timeline, then the runs, then Needs attention and Tasks on the left and Strains, Harvests, Environment targets, Runoff
  log and Room notes on the right; phones in that order.
- **Runs** (step 4; Gianni, 2026-11-24: "Like our room page should be just like his, but with more real time data from
  METRC and Growlink and the visualizer", then "Yes, build it" to the mockup; a run is "A whole plant cycle from clone
  cut to trim", Victoria). Cultivation Command's room page, with our data: a Now box (the run in the room, its day, its
  harvest and expected pounds, what Metrc holds, and "Next: Run N · cut by ... · flips ..." with the lined-up badge), the
  room timeline (63 days back to 137 ahead: clones, veg, flower, dry and trim per run, solid where it happened, dashed
  where planned; diamonds are Metrc's days), and a card per run (the one in the room, then the planned ones). Model:
  `CM.runs` and `CM.runStages` (pure, in the check). Past runs are the room's crops (`CM.history`), numbered from the oldest
  crop Metrc has (25th Room 1's current run is Run 8); each flips on the first day with a tenth of its plants in flower
  (`cult_metrc_batches`), else its harvest less the flower days; its clone cut is the planted day half its plants had
  (Metrc's PlantedDate, the day clones were entered, a few days after the real cut); its transplant 14 days later (Metrc
  has no transplant day; worked out, shown "≈"); its dry and trim from the trim sheets. The next run flips on this harvest
  plus the room's turnover days (1 to 3, the Runs switch), its clones cut on the calendar's CUT CLONES day (the card's
  "Tick: clones cut" ticks that task; ticked = rooting). Plans (`cult_runs`, Plan run, Same as last run, Edit flip date,
  + Plan new run) queue in flip order: each holds strains and lights per zone, clones = lights x plants per light (the
  plan's, else this room's last 3 crops, else 12), and optional cut, transplant and flip days (a flip set by hand isn't
  lined up: the room sits empty or overlaps, said on the badge and in Needs attention). The 8 wk / 9 wk switch sets
  `harvest_day` and moves the calendar's HARVEST and every task after it (keys kept, so ticks stay). The map switches
  between the run now and the next run's plan (no plants, clones per strain). A plan form survives the poll and redraws;
  while one is open, nothing else that moves a run's day can be pressed. After an independent review (11/24): a plan is
  placed by the day in its key (the lined-up day it was made for), so a flip set by hand moves the flip, never the plan to
  another run, and a plan whose run has passed is listed apart with Delete; a run harvested in parts keeps one number
  (plants cut early stay with the run in flower); a run's state and pounds follow the history's verdict (trimmed, part
  trimmed, check the sheets, waiting for the trim, drying; pounds only for a full trim); a run still in flower past its
  day pushes the next run's flip to its harvest; clones ticked early count from the tick day; with no TRANSPLANT task a
  run is in veg once its worked-out transplant day passes. When the plans read lands, or after Refresh, the whole page
  is drawn again unless a form or card is open.
- **The simpler room page** (Gianni, 2026-11-25: "This still feels cluttered", then "Maybe we should start with something a
  bit simpler like the google sheet rooms", "this data should be merged into the room map and timeline visualizer" of the
  Now box, a task schedule "under week by week environment", "a "mark complete" button that will track who marked it's
  complete and when", this crop's charts "expandable under the growlink section", "yes build it"). Top to bottom: Needs
  attention (drawn only when something needs it), Growlink's live tiles with "This crop's temperature and humidity"
  folded under them (`fpanel('chart')`; hovering either chart draws a line on that day in both, with the date, lights on and off and the plan), the room timeline with the run's line over it (`runLineHTML`: day, week, flip
  with Change, harvest with the expected pounds) and the next run under it (`nowNextHTML`), the room map beside the
  Strains (`.pair`, the map's line says what Metrc holds), Environment targets (the sheet's weeks with Growlink's
  actuals), Tasks (the sheet's whole cycle by default; each with Mark complete, then "Completed by <name> · <day, time>"
  and Undo, from `cult_task_done.done_by` / `done_at`), then More: Runs and plans, Harvests, Runoff log, Room notes, all
  folded. The Now box is gone. The timeline is a column a day (26 px) under month, weekday and date rows like a calendar,
  today marked in blue, scrolling sideways. Fold choices are kept under `cult.fold2` and the task range under
  `cult.range2`, so each device starts from the new defaults.
  **Harvest on the timeline** (Gianni, 2026-12-02: "where is harvest on here?"): each run's harvest day carries a Harvest
  label at the end of its Flower, so Dry keeps its own label (`tl-hv`; solid once Metrc has it, dashed while planned), and once Metrc shows the room
  harvested the line above says "harvested <day> (Metrc)" instead of the planned day.
- **No explanatory notes on the room page** (Gianni, 2026-11-25, of the lines under the map and strains and the blue
  chips: "this is clutter please exclude this kind of thing"). No footnotes saying where data comes from or how it is
  placed (the diagram's source, how dots are placed, how zones count, "Plants are Metrc's...", "Harvested here lately",
  the zone light chips, Metrc's flowering-day and "in Metrc as" chips, the targets' "Under each plan" line). Those rules
  live here, not on the page. Real problems still go to Needs attention; a missing or failed read still says so. Growlink's
  actuals under each weekly target read "Growlink 76.8 / 79°F · 61% off".
- **Overview page** (Gianni, 2026-11-25: "We also need to create and Overview page", from the sheet's OVERVIEW tab; "Only
  rooms that are on"). `#overview`, reached from the brand or the Overview link in a room page's crumbs; with one room
  switched on, the bare address still opens that room. Next dates (a row per room under its site: day of flower, the next
  run's clone cut, harvest, trim; done grey, late amber, within 7 days blue), Tasks, next 30 days (every room's calendar,
  the last week's not completed included, with Mark complete saved against the task's own room), and Next trims (each
  room's trim day with its zones' strains and lights). No explanatory notes. **Growlink now** (Gianni, same day: "I also want
  the growlink live data in there", with each site beside its rooms, "make the color coding more like the google sheet"): a
  row per room with its live readings judged like the room page's tiles (`CM.glView` with no log), the lights and the read
  time, from every switched-on room's `cult_growlink_now` row (no log or equipment), read on open, every 5 minutes while
  shown and on Refresh. Every Overview table has the site in its own cell spanning its rooms, and the sheet's colours
  (`--ov-*`): lavender headers and sites, a date to come pale yellow, done green with a check (struck through until 2026-12-03), today or late red,
  tomorrow orange, ACTION red, task rows banded by date; the dark look keeps the hues, darker. Off-plan Growlink cells
  are amber, as on the room page. The Lights cell is green while Growlink's schedule has the lights on and red while off (Gianni,
  same day: "maybe on in green and off in red?"). **One line per room** (Gianni, same day: "I want the next dates and growlink data on a
  single line"): a Rooms table, Next dates and Growlink now as two header groups (`ovRoomsHTML`), redrawn whole when
  Growlink is read again. **Every room of a site with a room switched on is listed** (Gianni, same day, of 25th Rooms 2 and
  3: "Show them now"): `cult_rooms` is read whole, `S.rooms` stays the rooms switched on (only they have pages, so only
  their names are links) and `S.ovAll` is what the Overview lists, tasks and Mark complete included.
  **A press on a Growlink reading opens its last 24 hours** (Gianni, same day: "clickable showing the past 24 hours as a
  graph"): a graph under the room's row (one at a time; the same reading closes it) of Growlink's log, the plan each
  reading was held to (dashed) and Growlink's lights-off hours shaded, with the low, high and now (`CM.glDay`,
  `ovChartHTML`); the room's log is read on the first press and again when over 5 minutes old. CO2 reads "lights off"
  instead of a plan in the dark, since CO2 is held to the plan only with the lights on.
  **Next trims list Metrc's strains** (Gianni, same day: "they should come from real time metrc data"): each room's strains
  in flower in Metrc now with their plants, and the lights of the zone that holds each (none for a strain on no zone).
  **The Overview's tasks are one list to scroll** (Gianni, 2026-12-03: "this should be a scroller (were we can scroll down
  for future stuff and up for all past tasks[saved in the database]) with today kind of highlighted"): above a blue Today line
  what the database holds (tasks marked complete, skipped or in progress, this cycle's and earlier cycles' (`CM.taskHistory`),
  one-offs, runoff logged or skipped, Notes tasks done on their day) and the last 3 days' still to do; below it every task
  still to come on the calendars (no 30-day cut; Notes tasks typed ahead, 30 days). Today's rows are tinted blue. The box
  opens on the Today line, keeps its place through a redraw, and its Today button scrolls back.
  **Still open | All** (Gianni, 2026-12-03: "two sub buttons (still open, all) with still open as the default, that should make
  it a bit easier to view what's left to do"): beside the title of the Overview's Tasks and on a room page's Tasks (`tshowSeg`,
  `S.taskShow`), one choice for both, kept for the visit only, so every visit opens on Still open. Still open hides what is
  done, skipped, submitted or logged and an earlier cycle's history (`ovRowOpen`, `taskOpen`; in progress is still open; a
  task more than 3 days past and never marked is past, not open). A row closed while its list is on screen (Mark complete,
  another person's save) stays there with its Undo until the list is left or switched (`S.tsKeep`, let go in `route()`), so
  nothing vanishes under a press.
  **The daily checklists are on the Overview's task list** (Gianni, 2026-12-03: "I feel like the opening a closing checklist
  should show up as the first and last task for each room on the overview page"): a facility's opening list is the first row of
  its day and its closing list the last (checklists are a facility's, so "25th · Whole facility"; its Task cell reads OPENING or CLOSING,
  plain like the other kinds: Gianni, 2026-12-03, of a green CHECKLIST cell: "I don't like the checklist being green maybe just
  call it opening?", green being what a completed row's date is); today's always once read (Not
  started with its items, N of M checked, or Submitted by who and when), earlier days' when they were started; Start, Continue or
  Open goes to that list (`ovCkLoad`, `ovCkRow`).
  **A completed row has a green date with a check** (Gianni, 2026-12-03, of the struck-through dates: "why are some crossed
  off ... I think we can do a better job of visualizing that they're complete", then "Go with option B (green date)" of three
  mockups): in the task lists (`table.ovk`: the Overview's tasks, the veg schedule) a done row's date cell is green with a
  check, not struck through, and its words stay full strength. The Rooms table's finished dates (clone cut, harvest, trim) and
  Next trims' got the same green check the same day (Gianni: "green check"), so done looks one way on the Overview.
  A finished checklist's or runoff's button reads View (it opens it to look at; it never re-opens anything), not Open.
  **Tasks are edited from the Overview too** (Gianni, same day: "it would probably be nice to be able to edit these from
  here as well"): each row's ⋯ opens the room page's own task editor (`taskMenu`: note, move to another day, skip, delete
  a one-off), the row shows the move and the note, and Add a task (`addTaskPop` with the rooms) picks the room in a
  typable box resolved with `pickFrom`.
  **A task's editor changes every part of it** (Gianni, same day: "the edit option needs to allow us to change any aspect
  of the task"): kind (typable), words, note and day, on the room page and the Overview. A calendar task's kind and words
  change the room's calendar through `cult_room_set`'s `tasks` (its key kept); its day and note are this cycle's
  (`cult_task_set`). A one-off's go through `cult_room_task_set` (kind and text since this day).
  **The room page's Growlink tiles open the same 24-hour graph** as the Overview's cells (Gianni, same day: "these should
  show the same 24 hour view when clicked"): `dayGraphHTML`, from the room's own log read (`S.gl.log`), at the top of the
  tile's details, above its sensors.
  **The graph's range** (Gianni, 2026-12-02: "24hr, 3days (default), 7days"): buttons beside both graphs' titles; one
  choice (`S.glSpanDays`) for the Overview's graph and the tiles', 3 days at each visit. `glSpanLoad` reads the room's
  `cult_growlink_log` for the range (only the rows since when over 5 minutes old; 1,000 rows a request, so 7 days, about
  2,000 rows, comes in pages); 24 hours on the room page uses its own log copy. Ticks: every 3 hours for 24 hours, every
  6 for 3 days (the day's name at midnight), each midnight for 7 days. Time off plan counts over the range shown.
  **Time off plan** (Gianni, same day: "a number that shows how often the growlink actual not aligned with the planned
  number. like some sort of average"): over the last 24 hours' readings that had a plan, the share off it (beyond
  `GL.TOL`) and the average gap above or below it (`CM.glDay`'s `offPct`, `avgGap`). The graph's key says "Off plan 38%
  of the time · 4.2% above it on average" (amber over 25%), and each room tile says "off plan 38% of 24 h" once an hour of
  readings had a plan. In Environment targets each reading has its own **Off plan** column (Gianni, same day: "I'd rather
  that on/off plan number to be it's own column", "that can be clicked for more info/graph"): the week's share of hours
  off the plan (amber over 25%; the Growlink line keeps only the averages); a press opens the week under its row, the
  hours held to the plan, above and below, and the graph from Growlink's hourly history (`CM.glWeekDay`, `envOffHTML`,
  `graphHTML` with a tick a day).
  **Veg is a room** (Gianni, same day: "are the veg rooms tracked in METRC? We might as well include them on the overview
  too", then "Yes, add veg", then "actually veg should be a room" and "Yes, build it" to the mockup; it replaced a Veg
  panel). Each site in Rooms ends with a Veg row (a button, then clones, strains, moms and the oldest batch, `vegSum`;
  then the veg room's sensors, below, else "No veg sensors connected"). It opens the site's Veg room, `#veg=<site>` (`renderVeg`, not a `cult_rooms` row): totals, then
  a panel per Metrc veg location with a row per strain (clones, tagged, moms, cut days, the oldest batch's age) and Goes
  to, the flower rooms whose planned runs (not passed) name the strain (`CM.vegView`, the rooms' `cult_runs`). Read on
  open, after 10 minutes and on Refresh (`ovVegLoad`). Metrc's veg is read only, like every Metrc number.
- **Top buttons and the Overview's filter** (Gianni, 2026-11-27: "Up at the very top I just want buttons for Overview and
  Trim Yields", replacing the typable page selector of the same day; "Right here I want buttons for All, 25th, 23rd, 15th,
  Olympic, Veg Only that filter the overview"). The top bar has Overview and Trim Yields (`#topnav`, the page shown
  pressed); rooms and Veg rooms open from the Overview. The Overview's header has All | 25th | 23rd | 15th | Olympic | Veg
  Only (`OVF`, `S.ovf`, kept on the device as `cult.ovf`): a facility shows only its rooms in every part (Rooms, Tasks,
  Next trims; `ovShown`), Veg Only shows every facility's veg (`allVegHTML`: Metrc's veg, clone cuts, veg tasks of the
  next 30 days), which was the All Veg page (`#allveg` opens it).
- **Alerts page** (`#alerts`; Gianni, 2026-11-27, of the open questions he couldn't answer: "we could potentially add these
  open question to an Alerts Page?", then "Yes, build it"). A third top-bar button, Alerts, with a count (open questions
  plus every room's alerts, `alertCount`). **Questions for the crew** (`cult_questions`, in `supabase/cultivation.sql`:
  read by whoever can open the page, answered only through `cult_question_answer`, an empty answer opening it again;
  added by Claude or Gianni by SQL, `~/claude-sql/pending/cult-alerts-questions.sql` for the first seven): open ones with
  an answer box, then Answered (who, when, Change). **When Claude needs something only the crew knows, it adds a question
  here instead of asking Gianni.** A `lights` question (one per room) is answered with lights-on and lights-off times,
  saved as the room's light hours (`cult_rooms.lights` `{on, off}`, `cult_room_set`'s `lights`); they stand in for
  Growlink's light schedule (`glRow` on the live rows, `histLit` filling the hourly history's lights where Growlink's
  doesn't say), so those rooms' readings are judged against the day and night plan. **Needs attention, every room**:
  each room's Needs attention (`roomWarns` and `roomAttn`, the same code as the room page; Growlink from the Overview's
  copy of the live rows, so off-plan readings that need the log show on the room page only) and its veg tasks not marked
  complete in the last 7 days, by site, each room's name opening it.
  **Alerts follow use** (Gianni, 2026-12-02: "since that app isn't fully in use yet, we shouldn't have this many alerts"):
  a facility's task reminders (Not marked complete, Veg tasks not marked complete) and its rooms' setup items (no next flip,
  tables given more lights than they have, Metrc strains on no zone, a harvest not on the trim sheets) show on Alerts and in
  its count only once someone there has marked a task complete, skipped, moved or noted one in the last 30 days
  (`tasksInUse`, `USE_DAYS`); Growlink's problems, the crew questions, a harvest waiting on its next run and a run Metrc
  doesn't match (both below) always show. A room page keeps its setup items and hides only the task reminders until then.
  **Reminders start with use** (Gianni, 2026-12-03, of a week of "Not marked complete" on Alerts the day 25th began: "Again,
  They've just started using the app today so lets not give them alerts for older stuff"): a task due before the day its
  facility first marked a task (`tasksFrom(site)`, never before `TASKS_FROM` = 2026-12-03, the day the growers started) is
  never late and never "not marked complete" (`pre` on the task): on Alerts and its count, a room's Needs attention and
  Tasks, the Overview's list, the veg schedule and the clone cut's day. What a room needs now (a harvest waiting on its next
  run, Growlink, Metrc strains on no zone) still shows whatever its day.
  **Answered questions are a page of their own** (Gianni, 2026-12-02: "answered questions are just clutter those should be in
  a subpage"): Open | Answered questions at the top (`#alerts`, `#alerts&answered`, the newest answer first, each with
  Change). Open has the questions still open (no panel when there are none) and every room's Needs attention; an answer
  saved there says it is under Answered questions.
  **A harvest waiting on its next run is always listed** (Gianni, same day, of 15th Room A's 11/29 harvest, emailed to Raul
  by hand that day: "the Room A thing hasn't been completed yet"): a room whose harvest is Raul's (from `RAUL_FROM`, or
  one the harvest email went out for) with the next run's strains not entered (no plan with strains, no zones saved since)
  says "Harvested 11/29: Run 8's strains aren't entered yet (harvest email sent 12/2)" first in its row, whatever the task
  use, and a press opens that plan (`#room=<id>&nextrun`); in flower with nothing entered, it opens Strains (`nextRunItem`).
  The page learns which harvests were emailed from `cult_harvest_emailed()` (`supabase/cultivation.sql`, applied from
  Gianni's Mac; the rooms the person sees, never who it went to), read at the start, with the 15-minute poll and on Refresh.
  **It says In progress once the plan has numbers** (Gianni, 2026-12-02: "Once Raul start putting number into this room it
  should show 'In Progress'"): a strain or plants on any row of the next run's plan, and the item reads "Harvested 11/29: Run
  8's strains: 3 entered (120 plants), 5 zones still blank, not sent to Art yet" with "In progress · who · when" (the plan's
  last change), leaves the count, and goes once every row has its strain and plants and all are sent to Art (`CM.planState`).
  **A run Metrc doesn't match is listed too** (Gianni, same day: "Yes, add it" to flagging a run where what Raul entered
  doesn't match Metrc; the rule had three independent reviews first, the code two): the run card's Metrc check (below;
  `metrcItems`), for people who set up rooms (`setupMine`), whatever the task use, on Alerts, its count and the room's
  Needs attention. A Metrc strain number with no name here comes first ("Metrc strain 2611 has no name here yet (60 plants
  in flower)", opening Strains, where Name it is); what else doesn't match is its own item: "Metrc doesn't match Run 8's
  plan (Zangbanger: 120 planned, 130 in flower)", or "...: 3 strains differ", opening the check on the run's card
  (`#room=<id>&metrc`). "In Metrc but on no zone" then leaves out the strains those items name. A room whose zones are its
  run's plan, or that has none saved since its harvest (in flower, or waiting on Raul's next run), has its plans read again
  when 15 minutes old on Alerts, the count and Refresh, for those who set up rooms (`plansMatter`), so a plan saved
  elsewhere counts without a reload; a plans read under way is shared by every caller.
  **Answers to alerts** (Gianni, 2026-12-02: "we need to add some obvious response options to the alerts", e.g. an empty
  room's "no readings are expected"): under each alert, for people who may check off tasks, In progress and the kind's
  "not an issue" (No readings expected for Growlink with no readings; Not an issue for the rest). In progress keeps it listed
  in blue with who and when (Undo) and drops it from the count and "N rooms need attention" ("· 1 in progress" says how
  many); Not an issue moves it under a folded Set aside line, with why, who, when and Undo, on Alerts and the room's Needs
  attention. A task reminder's buttons are the task's own (Mark complete, In progress); a harvest waiting on its next run says
  In progress by itself; what this page or the Mac job can't read, and the veg line, have none. Each alert has a key (`rk`:
  what it is and its episode: no readings by the crop's flip, stopped readings by the last one, off plan by the reading, way
  and day, an empty room by its harvest, a table by its numbers, a warning by its words, the Metrc check by its rows), so an
  answer lasts until the episode ends and a new one is a new alert. Stored in `cult_alert_responses` (`supabase/cultivation.sql`,
  applied from Gianni's Mac; Undo sets a row open, nothing deleted), read with the alerts at most every 2 minutes and on
  Refresh, saved only through `cult_alert_respond` (`cult_can_work`, the caller's own facilities by `cult_scope_guard`).
  **When each alert began** (Gianni, 2026-12-03: "there should probably be dates here right, like when did these alerts show
  up?"): Alerts is a row per alert with a Since column; a room page's item adds "since Mon 11/23" when its words don't already
  give that day. The day is the alert's own start where it has one (`since`: a task's day, the harvest, the oldest runoff day
  missed, the day a trim became late, Growlink's last reading, from its hourly history for a room with none now), else the
  first day the app saw it (`sk`: kept once in `cult_alert_seen` through `cult_alert_seen_add`, noted by anyone's page when it
  counts or draws the alert; `supabase/cultivation.sql`, applied from Gianni's Mac). A harvest email counts for its harvest
  when Metrc moves the day up to 3 weeks later (`CM.MAIL_SAME`; 15th Room A was emailed for 11/29, and Metrc had 12/1 on 12/3).
- **Daily checklists** (`#check&site=F&kind=open&day=YYYY-MM-DD`, opened from the Overview's Opening and Closing rows and the reminder emails: its top-bar button went 2026-12-03, Gianni: "not sure if the checklist needs it's own page?", then "Yes, remove it" to dropping the button and keeping the screen; Gianni, 2026-12-01, with the
  Opening and Closing Checklist SOPs: "a thing the growers are supposed to complete each day for each location", several
  growers working one list "simultaneously (like a google sheet)", tracking "who checked off which part and when", and
  "submitted and it sends a little email Like the BA app mileage submissions"). One opening and one closing list per
  facility per day (`supabase/cult-checklists.sql`, applied from Gianni's Mac). A day's list copies its template when its
  first item is checked (`cult_checklist_open`, today or the 7 days before), so a template edit never changes a list
  already started; each item's check is its own row with who and when (`cult_checklist_tick`; unchecking keeps the row
  as "Unchecked by"), so people never overwrite each other; a note per item. The page follows the day's lists and the
  shown list's checks live (Supabase Realtime, `ckSubscribe`) and reads them every 20 seconds besides. The facility is the
  address's, else the last used on the device (`cult.ckSite`); the list is Opening before 2 PM, else Closing. Submit
  (`cult_checklist_submit`; it asks first when items aren't checked) locks the list and calls the `cult-notify` edge
  function (`supabase/functions/cult-notify/`, deployed from the repo root with `--no-verify-jwt`, its Vault secret
  `cult_notify_secret` checked by `cult_notify_authorized`, Gmail through the BA app's account, like `crew-hours-notify`),
  which emails `cult_checklist_recipients` (Gianni on 2026-12-01, kept on the server only; else `ADMIN_EMAIL`), copying
  its rows marked `cc` (Raul since 2026-12-02, Gianni: "raul should be cc'd on these"), every
  item, who checked it and when, and what wasn't checked, once a submit (`cult_checklist_mail_log`). An editor can
  Reopen a list (its email goes again on the next submit) and Edit checklist (`cult_checklist_template_set`: title,
  items with their step, order). The SOPs' "Close/respect feed lines" is kept as written. **The date opens a month
  calendar** (Gianni, 2026-12-02: "if I click on the date a little calendar should pop up to make it easier to go to more
  distant dates"; `ckCalOpen`, in `#pop`, a bottom sheet on phones): days to come can't be picked, a dot marks the shown list
  submitted (green) or started (amber) from the facility's lists of that month. **Phones** (same day: "This page should also
  be optomized for phones"; `body.pg-check`): the top bar scrolls away, the facilities fill a row, bigger boxes and buttons,
  an item's words check it too, inputs at 16px (no zoom), Edit checklist at the bottom, and a bar fixed at the bottom with
  the count and Submit (`.ck-pbar`).
  **Reminders from the clock** (Gianni, 2026-12-03: "maybe there should be some kind of connection between this app and the
  timesheet app so we can see who clocked in, and if they haven't completed (or haven't started) the opening checklist, they
  receive a reminder email?", then "Yes, build it"; "Nick and Liz don't do the checklists only the hourly employees"): the hourly
  growers are the people with check-off access who can't change room setup and clocked in on Gusto that day (the Timesheet app's
  `ts_days`, matched by name). 30 minutes after a grower's first clock-in, if their facility's opening list isn't submitted, they
  get one email (not started, or how far it got, with a link); from 4 PM, anyone still clocked in whose closing list isn't
  submitted gets one too. Once per person, kind and day, copying Raul (`cult_ck_remind_cc`, set from Gianni's Mac). Checked every
  10 minutes by cron (`cult_ck_remind_check`, `supabase/cult-reminders.sql`, applied from Gianni's Mac), sent by cult-notify's
  'remind' job, which checks the list again first; on from `cult_ck_remind_settings.emails_from` (null: off).
- **Notes** (`#notes&site=F&day=YYYY-MM-DD`, the top bar's Notes after Overview; Gianni, 2026-12-02, with the growers'
  meeting notes doc: "this is their daily tasks sheet, They meet every morning creating this list of tast that need to be
  done at each facility", then "Let's just call the page Notes. Build it", taking the defaults offered: anyone who may check
  off tasks writes the list, the people named are names only (no logins), and the room calendars give suggestions only).
  One list per facility per day, laid out like their notes (**All**, the default with more than one facility, shows every facility
  the person sees, one panel each, like their doc; Gianni, same day: "there should be an all view"; **the date opens a month
  calendar** like Checklists', a dot on days with notes, up to 2 weeks ahead: "need to be able to click on the date"): the meeting (who came, the updates; one for every facility,
  `cult_notes_meetings`), then Flower, Veg and To fix / build. A task (`cult_notes_tasks`) names its room (read from its
  words: "Room B", "R3", the room's own letter or number; one room or none, changed in its editor) and who it is for
  (`@Rick` when adding, typed in part, from the crew list `cult_notes_people`; a name not on it is offered to add first),
  and is Not started, In progress or Done (who and when). Its buttons name their action (Gianni, 2026-12-03, after a stray press:
  "what does "to do" mean? i think it should be begin, and there should be someway to go back incase someone accidentally clicks
  somthing"): Begin, then Mark done, and Undo steps back one (done to in progress, in progress to not started); on the Notes page a
  task in progress has its Undo in the line under it. Undo of a done task from a room calendar unmarks the calendar's task too.
  Every task has a ⋯ for a note (Gianni, same day: "every task should have the little dots on the right so the employee can add
  notes if needed"): on the Overview and a room page a Notes task's ⋯ opens its note (`ntNoteMenu`), like the room tasks' ⋯. **What isn't done rolls over at the closing checklist** (Gianni,
  2026-12-03: "if a room closeout checklist is submitted and there are still unfinished tasks, they should automatically roll
  over to the next day (and it should be apparent that they rolled over), and me, raul, and the facilities growers should get
  an email notification of the list of incomplete tasks"; it replaced "carries over only from a day the list was used" and
  "carry-over is off for now" of 12/2 and 12/3): a task not done moves to the next day when its facility's closing checklist
  for the day is submitted, and on from there while each day's closing is in (`CM.noteRolled`, `CM.noteShows`, read from the
  submitted closings in `cult_checklists`). The closing ends the day, so tomorrow's list has them as soon as today's closing is
  submitted; without it a day still to come shows only its own tasks and the every-day ones. One in progress stays from the day
  it was started until it is done. Only tasks from 12/3 (`CM.ROLL_FROM`) roll: nothing older comes back. A task on a day after
  its own says "Rolled over from Thu 12/3" in amber (Notes, a room's Notes, the Overview; `ntRollWord`); an every-day task
  shows each day with that day's own status (`cult_notes_daily`). The closing submit also sends cult-notify's 'rollover' email
  (`cult_checklist_submit`, `supabase/cult-checklists.sql`, applied from Gianni's Mac): the facility's tasks left undone, which
  rolled over, and its every-day tasks not marked done, to its growers (`cult_notes_growers()`), copying
  `cult_checklist_recipients` (Gianni, and Raul copied); nothing undone, nothing sent; once a submit
  (`cult_rollover_mail_log`); from the closings of 12/4 (`ROLL_MAIL_FROM`; Gianni, of 12/3's, submitted before the
  email existed: "No, start tomorrow"). Send to team's lists include what rolled over. The meeting-doc sync doesn't add a line whose words
  are already on the list from an earlier day (`~/claude-sql/pending/cult-notes-doc-sync.sql`, 'rolled'). Today and up to 2 weeks ahead can be changed, past days
  only read; the meeting can be edited for the week before too. The room calendars' tasks due today are offered to add
  (their own words; marking one done here marks the calendar's too, `ref` cal|room|cycle|key). A room page shows its room's
  tasks of the day in a Notes panel just before Tasks (`ntRoomHTML`, status buttons only). Live like Checklists (Realtime,
  **The page is a doc** (Gianni, 2026-12-02: "Something were they can just seemlessly plug stuff in like their docs (same
  indentations)", "like a google doc that Raul, Nick, and Liz can seemlessly put together during their morning 7am meetings",
  "probably going to need an + task", then "Yes, build it" to the mockup): Attendees and Updates typed in place, then each
  facility with Flower tasks, Veg tasks and To fix / build as numbered lines typed straight in. Enter makes the next line,
  Backspace on an empty line deletes it (Undo; `cult_note_set`'s `restore`), + Task adds one at the end, a paste of several
  lines makes a task of each (`CM.notePaste`: their doc's "TASK 3 -" and bullets go, its headings set the section). Each
  line has a typable room box (Whole facility, the facility's rooms, Veg, Dry room: `room_id`, else `place` 'veg' | 'dry';
  read from the words until one is picked; Veg tasks start in Veg), its status and ⋯ (every day, move, note, delete).
  @names live in the words ("@Ri" becomes "@Rick" on leaving the line; `who` is read from them). Lines save as they are
  typed (`p_sort` places a line between two others) and the others' come in live: the doc is drawn once and patched
  (`ntPatch`), never replacing a box someone is typing in; two people typing the updates keep each other's lines
  (`CM.mergeLines`). **Send to team** (Gianni, same day: "a Send to team button at the bottom that sends an Email alert to
  the growers letting them know new tasks have been added for the day"): for who may set up rooms (`ntCanSend`), under the
  lists shown; it says first who gets each facility's list (`cult_notes_send` with `p_dry`), then cult-notify (job 'notes')
  emails each facility's growers (`cult_notes_growers()`: who checks off tasks there but doesn't set up rooms, never an admin
  or a login removed or deleted) their list, and one copy of everything to `cult_invite_cc` (Gianni). A press is a
  `cult_notes_sends` row (names only, never addresses); the bar then says when, by whom and to whom, and how many tasks were
  added since (Send update marks them NEW). **The Overview shows the Notes tasks** (Gianni, same day: "I want these Notes
  tasks to be visible hear on the overview ... (maybe the daily tasks are indentented)"): today's lists and the tasks typed
  for days ahead, each on its day after that day's room tasks, indented (↳ facility · room), tagged DAILY, with their own
  To do / In progress / Done (`ovNtRow`, `ovNtLoad`, read every minute); the Daily tasks box hides them (`cult.ovNotes`).
  every 30 seconds besides). Reads and saves stay in the person's facilities (the read policies and `cult_scope_guard`);
  every save needs the check-off permission (`cult_note_add`, `cult_note_set`, `cult_note_daily`, `cult_notes_meeting_set`,
  `cult_notes_person_add`; `supabase/cult-notes.sql`, applied from Gianni's Mac). **No notifications** (Gianni, same day:
  "Since this feature is just being added today, no one should receive any notification yet"). The 12/2 meeting's list
  was loaded as the start (`~/claude-sql/pending/cult-notes-seed.sql`, names kept out of this repo).
  **The meeting doc fills Notes until they use the app** (Gianni, 2026-12-03: "maybe you can check it and update the daily
  tasks until they start using the app properly"): every 15 minutes, 5 AM to 9 PM, a job on Gianni's Mac
  (`~/ar-automation/cult-notes-doc-sync.py`, launchd `com.wizardtrees.cult-notes-doc`) reads today's section of the growers'
  meeting notes Google doc (its id in `~/ar-automation/.env`, never here) and sends it to the token-gated `cult_notes_doc_sync()`:
  new lines are added (created by 'meeting notes doc'), its own untouched lines the doc dropped are taken away, the meeting is
  filled while nobody has typed it in the app, and a facility whose day someone has typed in the app is left alone. Off: touch
  `~/ar-automation/data/cult/notes-doc-off`.
- **Tasks from the Overview, any room** (Gianni, 2026-11-27: "From the overview page we should be able to add/remove tasks
  from any facility seemlessly"): Add a task takes any room (typable) and Once (a one-off) or Every cycle (onto the room's
  calendar at the day of flower its date falls on this cycle, 1 to 150); a task's ⋯ has Skip (this cycle), Delete (a
  one-off) and Remove from calendar (every cycle from now on; never the FLIP or HARVEST task, `CAL_KEEP`), through
  `calSave` and `cult_room_set`'s `tasks`.
  **A facility first** (Gianni, 2026-12-03: "as an admin, I should be able to add a task for any facility from here, with a
  facility drop down, for growers, the dropdown would be fixed to their facility"): Add a task on the Overview opens with
  Facility, a typable box of the facilities the person sees (`ntSites()`; the one the Overview is filtered to is picked; fixed,
  shown as words, when there is only one, a grower's own), then Room with the Notes page's choices there (`ntPlaces`: Whole
  facility first and picked, each room, Veg, Dry room). A room adds a room task as before (Once, or Every cycle for who may set
  up rooms). Whole facility, Veg or Dry room adds a task to that facility's Notes list for the due day (today to 2 weeks
  ahead, `cult_note_add`), so it is one of the Overview's "Whole facility" rows: its Kind box becomes Section (Flower tasks,
  Veg tasks for the veg, To fix / build) and Repeat is Once or Every day. Adding one turns the Daily tasks switch on for the
  visit. A room page's Add a task still adds to its own room.
- **Almost everything on the page is editable** (Gianni, 2026-11-25: "This should also be editable. Almost everything will
  need to be editable"). Build each new panel with an edit path, and give an existing one that has none an Edit button
  when it is touched. Environment targets: Edit targets (each week's day / night temperature and humidity, VPD, CO2 with
  blank for none, the lights note), saved through `cult_room_set`'s `env` in the sheet's own wording ("80f - 78f",
  "62% - 60%", "n/CO2"), numbers held to sane ranges (`ENV_RANGE`).
  Task calendar (Gianni, same day: "Task calendar"): Edit calendar on Tasks changes each task's day, kind (typable, `KINDS`)
  and words, adds and removes tasks, through `cult_room_set`'s `tasks`. Each task carries the `key` its ticks are stored
  under (`CM.taskKey` takes a stored key first), kept through a new day or new words, so ticks stay; a HARVEST task's day
  also sets `harvest_day`.
- **The veg schedule, on each facility's Veg page and All Veg** (Gianni, 2026-11-27, of the sheet's VEG - ALL LOCATIONS
  tab: "I think this info should be on the per facility veg room page and a page called All Veg"). Each flower room has a
  veg schedule (`cult_rooms.veg_tasks`, up to 40 `{day, kind, text, key}`, day 1 the transplant as the sheet counts; set
  through `cult_room_set`'s `veg_tasks`; seeded from the sheet's tab as of 2026-11-24 by
  `~/claude-sql/pending/cult-veg-seed.sql`: 23rd Room 1 has its own, the other 25th, 23rd and 15th rooms share one, Olympic
  has none on the sheet). `CM.vegSchedule` dates it from the transplant of the run going into the room (the plan's
  transplant day, the calendar's TRANSPLANT, else 14 days after the clone cut, "≈" in the room's line and Clone cuts);
  Mark complete stores `VEG|day|TEXT` ticks in `cult_task_done` under the room and the run's flip (a tick counts within 3
  weeks of it). A facility's Veg page (`#veg=<site>`) has Clone cuts (each room's next run: cut, transplant, flip; the
  sheet's ROOM / CUTTING DAY list, from the runs, not the sheet's typed days) and Veg schedule (each room's tasks, Edit per
  room), then Metrc's veg. The Overview's Veg Only (it was the All Veg page, `#allveg`): each facility's Metrc veg in a
  line, every room's clone cuts, and the veg tasks of the next 30 days (and the last week's not done). Both is a kind (the sheet's veg tasks use it). The tab's ENVIRONMENT table is the 9-week flower one, not shown.
- **Trim Yields page** (`#trims`, the top bar's Trim Yields; two pages at its top since 2026-12-02, Gianni: "Trims (the
  default) and Plan a Room": `#trims` and `#trims&plan`; Gianni, 2026-11-26, from a grower's ask: "have the
  app record yields for each room for each strain ... how many plants we need to put in to hit a certain yield so I can
  have an even amount of all the strains we put in a room"; he named it "Trim Yields", a block per room with each trim's
  dates, total, bigs and smalls "laid out vertically for each trim", past on the left and projected on the right, a
  trim's strains on a click, Plan a room below). Rooms switched on, by site; a column per trim, aligned on the last one,
  then Next trim and After that (≈, the sheet's yellow), opening on the newest. Flower = bigs + smalls (the trim sheets'
  littles), in pounds. Model (CM, tested): `strainYields` (every room's trimmed crops, each strain line whose plants are
  Metrc's, by `skey`), `yieldFor` (the strain's average per plant at the room's own facility only, never another
  site's; "low confidence" under `SITE_MIN` = 3 crops; one the facility hasn't trimmed: the room's average), `roomUsual` (the room's last 3 trimmed crops), `projectTrim` (strains x plants at their
  yield, an unknown strain at the room's usual per plant; under half the room's usual plants in Metrc: the room's usual
  pounds), `roomTrims` (from `runs()`: trims on the sheets, a part trim, two tabs to check; then a harvest waiting, the
  crop in flower, the next run by its plan's strains or the room's usual), `planSplit` (even pounds: plants in inverse to
  yield per plant, whole plants adding up; or a target each). Every room's `cult_room_history` is read for the yields
  (cached an hour). Plan a room: typable Room and strains (`pickFrom`), plants (default: the room's plants in Metrc, else
  its usual), Even pounds or Target lb each; strains default to those with 10 or more plants in the room. Not saved.
  A trim's strains open in a bubble beside it (Gianni, same day: "I'd prefer if the more info is a pop up bubble"):
  `showPop(..., { wide: true })`, the trim's column outlined; the same trim, ×, Escape or a press elsewhere closes it.
  **Fewer plants grow bigger** (Gianni, 2026-11-27, of 25th Room 1's next trim at 76 lb from the 266 plants Metrc has, its
  usual 375: "that doesn't seem like an accurate estimate"; the room had made 105 to 121 lb from 351 to 410 plants). A
  plant's yield is scaled by the square root of the room's usual plants (`roomUsual`'s `pAvg`, the mean of its last 3
  trimmed crops) over the plants in it, held to half to double (`CM.density`), in trims to come and in Plan a room (its
  target mode finds the fewest whole plants that reach each target at the yield their total gives). Backtested that day
  on 18 trims, each against the strains' yields from before it: 10.4% average miss with each facility's own averages (11.0%
  with other sites' mixed in, 12.8% with neither); Room 1 came to 91 lb. The trim's bubble and Plan a room say it in one
  line when it moves a plant's yield 2% or more. **Each facility's own numbers only** (Gianni, same day: "I don't think I
  want to do all sites for the estimate, I think I'd rather make it clear what the average per plant yield for the strain
  is at this specific facility"): the bubble's and Plan a room's "25th avg per plant" column is the strain's average at
  that facility before the rule ("25th average · 3 crops", "low confidence" under 3), the rule moving only the pounds; a
  strain not trimmed there yet takes the room's average and says so. **Pheno cuts are their own strains in yields** (Gianni, 2026-11-30, of
  Black Light's 23rd average including "Black Light #27": "Separate them"): `ykey` keeps the # numbers (`skey` with them; a number after the name is the same pheno written without its #,
  "Black Light 27" = "Black Light #27"),
  in `strainYields`, `yieldFor` and Plan a room's strain lists; a pheno with no crops of its own at the facility takes
  the room's average. The history still meets trim lines and Metrc's harvests by `skey`, phenos together. **Conservative as a rule** (Gianni, 2026-11-30, of 23rd Room 1's
  next trim at 123 lb from the 444 plants Metrc harvested at their 23rd averages: "that's not an average of previous trims
  and I'd prefer a more conservative estimate as a rule"): a trim to come, from strains or from the room's usual, is never
  above the room's average of its last 3 trims nor its last trim, whichever is lower (`trimCap`, `roomUsual`'s `last`);
  the strains' parts are scaled down alike and the bubble says what they came to. Backtested that day on 20 trims: 8.7%
  average miss, against 11.0% uncapped, which ran 6.9% high on average (10.5% held to the average alone).
- **Strains: In Metrc and Zones are one panel** (Gianni, 2026-11-24: "the in metrc and zones section seem like they're
  doing the exact same thing?", then "Yes, merge them"). One table, a row per zone: its strain (Metrc's name beside it
  when Metrc records it as another; a strain number, named here), lights, Metrc's plants placed on it, the days they went
  into flower, and For; then Metrc's strains on no zone. Above it Metrc's and the zones' notes and each table's lights;
  under it what Metrc shows lately and when it was read. Edit zones swaps the table for the zone editor. Its line: what
  is wrong first, then "266 plants · 9 strains on 4 zones · into flower 10/31 (176), 11/3 (90)". Phones move a row's
  lights and For under its name. Nothing is called "not in Metrc" before Metrc is read.
  **No For column** (Gianni, 2026-12-02: "this column feels unnecessary"): neither the Strains table nor the zone editor shows
  For (`cult_zones.pack`); a zone keeps what it had when the zones are saved (`data-pack`).
- **After a harvest the zones are emptied for the next run** (Gianni, 2026-12-02, after a meeting with Raul, the head grower:
  after a room is harvested "Raul typically fills out a new strain section, which is then sent to Art (our Metrc guy) who puts
  them into Metrc. So we need to have this app check for when a harvest has been done, update the page so the zones are empty
  and a new run for that room can be entered"). A room's zones are the last run's (`zonesLast`) when Metrc has a harvest and
  no zone was saved on or after it: with nothing in flower, its last harvest, and the zones copied from the sheet ("seed")
  don't count; in flower, the harvest before this run's flip. The map and Strains then show no zones; in flower with no plan for the run, Strains
  offers Enter strains (one blank row per last run's zone with its lights) and Same as last run (strains, lights and plants,
  never In Metrc as). Saving is Save zones as ever; the zones it replaces are kept in
  `cult_zone_history`. On 2026-12-02 that was 15th Room A (harvested 11/29) and 23rd Room 1 (11/21).
  **The harvest email, Copy for text and the Metrc check** (Gianni, same day: "the sheet notices when a harvest has happened
  any empties the room -> an email is sent to Raul with a link that takes him to that rooms strain section to set up a new
  room, after he's entered it, their should be a copy for txt button that let's him copy the new run and paste them into a
  text to Art, there should also be some sort of checker that confirms what's in metrc = what Raul entered"; he turned down
  emailing Art). Hourly (`cron` cult-harvest-check, :23) `cult_harvest_check()` makes one `cult_harvest_notices` row per room
  Metrc shows harvested in the last 14 days with nothing in flower and no zones saved by a person since (`cult_harvest_due`,
  the SQL twin of `zonesLast`), and cult-notify (job 'harvest') emails `cult_harvest_recipients` (Raul; server-side only) a
  link that opens the next run's plan (`#room=<id>&nextrun`, below; `&strains`, the first drafts' link, still opens Strains). An unsent
  notice is retried hourly, 5 tries in 2 days. The two harvests there at go-live (15th Room A 11/29, 23rd Room 1 11/21) were
  held (`note` set), not emailed (15th Room A's was sent by hand, below), and the hourly check emails no harvest before
  2026-12-02 (Gianni: "Considering we are
  just starting to use the app now, we shouldn't be sending stuff for older things"). Every cult-notify subject (harvest and
  checklist emails) starts with a leaf (same day: "a little weedleaf symbol in the Subject line for alerts from this app"),
  sent as the RFC 2047 word `=?UTF-8?B?8J+Mvw==?=` after a space, so the subject stays ASCII and never starts with "=?"
  (denomailer re-encodes a subject that is non-ASCII or starts with "=?", and garbles long ones, as the BA app found). `preview: true` sends a harvest email as "Draft:" to `cult_invite_cc` (Gianni). Every harvest email copies `cult_invite_cc` (Gianni,
  2026-12-02: "yes" to being copied on every harvest email, the way invites are), never someone already on To.
  **Harvest emails are on from 2026-12-02** (Gianni, 2026-12-02: "yes" to switching them on from today; they were off at
  first, through the Daily Tasks session: "no one should receive any notification yet"): `cult_harvest_settings.emails_from`
  is the first harvest day emailed, and null switches the hourly check off; it is set from Gianni's Mac, on his word. 15th
  Room A's 11/29 notice was released and emailed to Raul by hand the same day (Gianni: "yes" to sending it anyway, though that
  run comes from Metrc); 23rd Room 1's 11/21 notice stays held. The zone editor has Plants (the plants going in, `cult_zones.plan_plants`, whole numbers to
  5,000; Same as last run carries them).
  **The new run is entered on its plan** (Gianni, 2026-12-02: "this new run should naturally be entered in the run section",
  then "Yes, build it"). After a harvest the Strains panel says only "Harvested 11/29" and Plan Run N (`data-toplan`,
  `toNextPlan`), which opens the next run's plan form in Runs and plans, seeded with the last run's zones and lights, strains
  blank (`lastZoneRows`); a run whose lined-up flip has passed opens it too and needs its Flip at Save (`NOKEY`). The plan
  form has Plants per row (`cult_run_save` takes `plants`, whole numbers to 5,000). A planned run's card has Copy for text
  (`planText`: the room and run, each strain's plants going in, else its lights, and zones, and the total, for Raul to paste
  into a text to Art). Once Metrc has the run in flower and no zones were saved since the harvest before it, its plan's
  strains are the room's zones (`planZonesOf`: the plan with strains within 21 days of the flip; Edit zones saves them as the
  room's own), and the card of the run in the room has the Metrc check (`CM.metrcCheck`, `metrcCheckHTML`), only on a run
  Raul entered (the harvest before it was his, or the run has a plan) once a zone has a strain and its Plants. Metrc gives two
  numbers per strain of the crop in flower: in flower now, and every plant that went into flower in the crop (`P.went`,
  culled or cut since included); a strain matches when now <= planned <= went, so a cull, or a cull replaced (23rd Room 3's
  of 10/21), never reads as a mismatch. Zones pair first with the strains in flower (as the Strains panel pairs them), then
  with strains of the crop that have none left. More in flower than planned, a strain in flower that isn't on the plan, and
  a strain number with no name here don't match at once; fewer than planned waits 21 days (`FILL_DAYS`) from the first day
  a tenth of the run went in (the 12 crops Metrc had on 2026-12-02 went in within 12 days of that; 15th Room A's 8 early
  plants of 9/29 never start the clock); a strain with a blank Plants box isn't checked ("Plants blank: X", or the plan's
  own "No plants entered yet" line while the plan holds the zones). The harvest before a run is the newest on or before
  Metrc's flip within 21 days of it, else the newest on or before the flip + 21 days (`CM.harvestBefore`, `zonesLast` too:
  a harvest over two days with the run going in between keeps the first; 25th Room 1's flip was typed on its 10/29 harvest
  day). Nothing is raised on a Metrc read over 7 hours old or one the job says is behind (`metrcFresh`). Its words say "planned" for the plan (the card's
  first line uses "entered" for Metrc's clones), "in flower" for Metrc's plants now and "went into flower" for every plant
  moved in: "Metrc check: not in Metrc yet (9 strains, 400 plants planned)", grey "So far 180 of the 400 plants planned have
  gone into flower in Metrc", green "Metrc matches the plan: 9 strains, 400 plants", amber "Metrc doesn't match the plan"
  with each strain ("Zangbanger: 120 planned, 80 went into flower", "Cream: 81 in flower, not on the plan"). A plant count
  or In Metrc as is put right with Edit zones on the check (for those who set up rooms) where the room's own zones hold the
  run, or with the card's Edit plan while its plan holds them (A bit at a time); typing what really went in clears it. Who
  sees it, the 21 days and what counts are Claude's choices after those reviews. The page reads every `cult_metrc_plants`
  row a page at a time (1,000 a request). The
  harvest email's link (`#room=<id>&nextrun`) opens that form once the plans are read (`S.toPlan`). After a past harvest
  (below) Plan Run N is there but not the primary button, and the panel says nothing is in flower in Metrc yet.
  **A bit at a time** (Gianni, 2026-12-02, after Raul: "I sent it to Art as I load the plants in the room. So like for example
  I'll load 1 strain today and 2 more strain in 6 days"; then "when he copies for text it should only take the completed
  portions"): Copy for text takes only finished rows (a strain with its plants), those not sent to Art yet (else all of them
  again, "Copy all for text"), and marks them sent today (`sent` on the plan's row, kept while its strain and plants stay the
  ones sent; a run copied from another never carries it). The card says what was sent when, what isn't yet and which strains
  have no plants entered. The run in the room keeps Edit plan and Copy for text while its zones are its plan's, so strains
  loaded after Metrc has the first ones are added on the same plan.
  **Harvests before 2026-12-02 take the new run from Metrc once Metrc has it in flower** (Gianni, 2026-12-02, of 23rd Room 1's
  11/21 harvest: "In the future starting today, Raul will input the new strain for the new run and send to Art, but for past
  stuff you can just get this info from METRC"). `CM.zonesLast` (in the model, tested) marks a harvest before `CM.RAUL_FROM`
  (2026-12-02) `metrc` once Metrc has plants in flower there: no one is asked for strains (no "not entered" or "on no zone"
  warnings, Enter strains not the primary button), the run, its flip, plants and clone cut are Metrc's as for any run,
  Strains lists Metrc's strains, and From Metrc fills the zone editor with each strain and its plants for the zones to be
  typed (Metrc has no zones). **A room still empty waits for its next run like any other** (Gianni, same day, of 23rd Room 1,
  empty since 11/21: "shouldn't there be an alert/task for the new run in this room??"): whatever the harvest day, Alerts
  lists "Harvested 11/21: Run N's strains aren't entered yet" and Strains offers Plan Run N. A harvest the harvest email went
  out for is Raul's whatever its day (`zonesLast`'s `mailed`): 15th Room A's of 11/29, sent to him by hand on 12/2; 23rd
  Room 1's notice is still held (not emailed).
  **A sheet copy counts only for a run in flower on its day**: the zones copied from the sheet on 11/24 count as a run's
  only when that run had flipped by then (23rd Room 1's copy was the run harvested 11/21, so it never becomes the next one's).
  **The next run's passed clone cut follows use** (same day): "cut-by passed N days ago, not marked complete" shows only once
  the facility uses tasks (`tasksInUse`, like the other task reminders).
- **The room map's lights are hollow yellow rings** and no strain colour is yellow (Gianni, 2026-11-24: "are yellow dots
  lights?": a mustard strain's plant dots looked like the lights). Plants are small filled dots in their strain's colour.
- **Harvests, crop by crop** (step 3, 2026-11-24; Gianni, of every Wizard Trees login seeing each room's harvest and trim
  pounds: "Yes, show them"). A Harvests panel after Strains: a row per crop (a button), newest first, the expected
  harvest on top; a click opens its trim report under it (flower = bigs + littles, lb per light, bigs %, g per plant, trim
  leaf, dry / wet, against the crop before and the 3 before it, a strain table). The Harvest tile says "about N lb";
  Needs attention says "not on the trim sheets yet" 15 to 45 days after a harvest. No room timeline (the progress bar is
  it). Rules (`CM.history`, tested): a crop is the room's Metrc harvest days cut at 3 weeks; a tab goes to the latest
  harvest day 3 to 30 days before it (else 0 to 2); a copied tab and a no-bigs line repeating an earlier tab's trim count
  once; a tab under 1.2 lb per light is partial; a crop is trimmed only once a full tab starts on or after its last
  harvest day (before that it is drying or waiting, "partly", with no numbers); two full tabs for one harvest day read
  "check the sheets", with no numbers. lb per light uses the trim sheet's lights. Expected = the room's last 3 trimmed
  crops' average lb per light x the last trim sheet's lights (the zones' sum only beside it: a zone with no lights counts
  as none). Strains meet Metrc's harvests by strain number, else by name (ZB, DM, LL, NY, BM, BL, BD, TP; M8 and Medusa =
  Voodoo; Jungle Juice = Antidote; Zan or Zang = Zangria in a cross); the names on Metrc's packages only for a line nothing
  else matched, said on the page; a shared harvest, or plants that put a strain's g per plant over 3 times or under a
  third of the crop's, show no plants. Olympic's trim sheets number the trims, not the rooms: there a tab goes to the room
  whose harvest 3 to 30 days before shares the most of its strain numbers. A line that names a room ("Phenos (Room C)",
  15th's 6 Lighter) goes to that room when it had a harvest then. Pounds only, never dollars.
- **The daily runoff task** (Gianni, 2026-12-02, with a photo of the growers' paper RUN OFF & FEED LOG, a line per bench per day:
  "We need to add a runoff task, looks like it's daily, for each room each day where the growers can enter these numbers";
  the rules below had two independent reviews). Every day a room has plants in flower it has one Runoff task, "Feed and
  runoff, each zone" (`CM.runoffDays`), from 12/3 (`RUNOFF_FROM`: it shipped late on 12/2, which the growers logged on
  paper; on 12/2 only that day showed). It is done once every zone holding plants this run has a `cult_runoff` row that day
  (`roNeed`: the zones Metrc's plants are placed on; the map's, else the zones saved, when none are known or Metrc has
  strains on no zone, so 15th Room B's empty back table is never asked for), and says "Logged by <name> · <when>"; part
  logged says which zones. Skip ("No runoff", for a harvest or a no-feed day) is the task's `RUNOFF|<day>` row through
  `cult_task_set` under the room's cycle, with Undo. It sits in the room's Tasks on its day (every range, the whole cycle
  too), and the Overview's task list shows each room's runoff still to log (Enter numbers opens that room's form for that
  day: `#room=<id>&runoff`, which then leaves the address). Days before today not logged (late, 3 days) are listed, and make
  one Needs attention line ("Runoff not logged: Tue 12/8 zones 3, 4; Mon 12/7 all zones", its own kind `runoff`), only at a
  facility that has logged runoff in the app in the last 30 days (`runoffInUse`): runoff reminders follow runoff use, the way
  task reminders follow task use; growers who can check off tasks see it, veg-only people don't. Enter numbers (and Log
  runoff) opens one form for the whole day in the Runoff log (`roFormHTML`): a line per zone in the sheet's order, Feed
  amount (ml), EC and pH, then Runoff amount (ml), EC and pH (`RO_F`, the log table and the printed runoff pages too), the %
  worked out as it is typed, a note, and a day box (today or before) that changes the day when it is left or after a pause,
  never on each key; zones already logged show what was logged, who and when, with × to remove, and a day fully logged has
  only Close. Numbers are typed as text and read strictly: a comma or a second point is refused, never rewritten. Phones get
  a card per zone with each box named, at 16px. Save logs each typed zone (`cult_runoff_add`, unchanged) and closes only its
  own form; what fails stays typed. Without check-off permission the task opens the log, read only. The runoff read is the
  last 40 days. The form holds the page's redraws only while something is typed in it.
- **Tasks.** A tick belongs to the cycle it was made in and still counts after the flip is corrected by up to 3 weeks;
  an untick clears it under every date it is stored under. A past task not ticked shows as not ticked for 3 days, then
  just past.
  **In progress** (Gianni, 2026-12-02: "Can we add some more options to the task like in progress?", then "Yes, add it"): a
  task's ⋯ menu has In progress / Not in progress beside Skip (status 'progress' in `cult_task_done` and `cult_room_tasks`);
  the row (room page and Overview) says "In progress · who · when" in blue and keeps Mark complete; it is never late, never
  "Not marked complete", and stays in Tasks' now group. **In progress is a button beside Mark complete** (Gianni, same day, of
  the Overview's tasks: "why am i not seeing other option besides mark complete, like in progress"): on every task row (the
  Overview, room pages, Alerts' task reminders and the veg schedule; `taskBtns`, `progTask`, `vegProg`), the blue line with
  Undo; the ⋯ menu keeps it too.
- **Every pick-list is typable** (input + datalist, resolved with `pickFrom`; anything else is refused and the last good
  value stays). The check fails on a `<select>`.
- **Growlink is read only** (Gianni, 2026-11-24: "this api should be used for read only no writes"). The job uses the API
  key of the view-only claude@ Growlink login (`GROWLINK_API_KEY` and `GROWLINK_ORG_ID` in `~/ar-automation/.env`; never
  press Rotate on that key), and `lib/growlink.mjs` refuses any call off its read-only allow-list (organizations, rooms,
  sensors, set points, live readings, active alerts), never follows a redirect, and pins the units (°F, kPa, lux). The
  page reads only the database's copy. Growlink's live readings carry UTC times with no zone. 23rd, 25th and Olympic
  Room 3 have Growlink; 15th has none.
- **What the Growlink job keeps when something fails:** a room Growlink sends no readings for keeps its last reading (so
  the page can say since when); a room whose sensor list or set points can't be read keeps its last ones (said in the
  room's note); a failed hourly room list is used for up to a day and tried again after 15 minutes; a room whose Growlink
  name stops matching an app room loses its row (the page then says Growlink has no room of that name). Growlink's light
  schedule and set points are not used where plainly not kept up (a lights-on day under 10 hours, a Growlink run 14 or
  more days past its length, a CO2 set point under 300 ppm): on 2026-11-24 that is 23rd Rooms 1-3 and Olympic Room 3,
  whose Growlink profile reads 08:00-16:00 and 75 ppm. Their real light hours are asked on the Alerts page (2026-11-27);
  once typed there they are used instead.
- **Live readings beside the plan** (2026-11-24; at the top of the room page under the status line since Gianni asked the
  same day: "can we put this real time growlink stuff up at the top of the page?"; the Environment targets panel keeps
  only the weekly table; each tile's line covers the readings it has, up to a day): a tile per kind of reading (temp, humidity, VPD, CO2,
  light, and substrate VWC, EC and temperature where a room has probes), Growlink's own average sensor where it
  has one, else the mean of the sensors still reading. **A substrate probe at exactly 0 is dead** (Growlink sends 0 for an
  unplugged one; Gianni, 2026-12-03: "can we show vwc", when 23rd Room 3's two dead probes pulled its VWC from 37% to 28%):
  listed with no reading and left out of the mean, on the page (`GL.DEAD0`) and in the job's log averages (`DEAD0`); a light
  level of 0 is still a reading. **A probe under 2% VWC is out of the media** (Gianni, 2026-12-04: "yes", after Olympic
  Room 3's AROYA zone 4 read 0.6-0.8% all day with EC 0; `GL.VWC_MIN`, the jobs' `VWC_MIN`): never a reading. An AROYA or
  Grodan zone under it has all its readings left out (VWC, EC, temperature); Growlink's probes aren't grouped by probe (one
  controller holds them all), so there only the VWC probe is. Only 23rd Rooms 2 and 3 have Growlink substrate probes; 25th and Olympic use AROYA and 15th
  uses Grodan (their probes, below). Each shows the sheet's plan for the week (DAY/NIGHT TEMP and HUM:
  the day number while Growlink's schedule has the lights on, the night one while off; VPD; CO2 only with the lights on)
  and Growlink's set point; a click lists its sensors and the last day's range. A tile goes amber more than 2°F, 5%
  humidity, 0.2 kPa or 200 ppm CO2 off the plan, or when the light level is at odds with the schedule 30 minutes after a
  switch (under 1,000 lux with the lights on, over 500 off); 30 minutes of that, or readings that stop, go to Needs
  attention. Gianni confirmed the 2°F / 5% / 0.2 kPa / 200 ppm margins (2026-11-24: "Those are fine"); the light-level
  limits are still Claude's assumption. Readings are judged only while the room
  is in flower; over 20 minutes old they show as old and are never judged. Needs attention names what stopped: the
  page's own reads, the job on Gianni's Mac, or Growlink. The page reads the open room's row every 5 minutes (only the
  log rows since its last read), and again when a room is reopened with an older copy.
- **Veg and dry rooms' sensors** (Gianni, 2026-12-04: "yes" to showing Growlink's veg readings on the Veg rooms instead of
  "No Growlink in veg", "yes" to Olympic's two dry rooms on the Overview, and of Growlink's "Olympic room 4": "I think it's a
  4th room that's being built out"). A place (`cult_places`, in `supabase/cult-growlink.sql`, applied from Gianni's Mac) is a
  Growlink room that isn't a flower room: 23rd Veg (VWC, substrate EC and temp), Olympic's veg room (temp, humidity, CO2,
  light, VPD) and its two dry rooms (temp, humidity, light, VPD). The job's save files a Growlink room under the flower room of
  the same name, else under the place of that Growlink name (`cult_gl_place`), and answers `places`; a place's live row and
  log are saved under its id (the foreign key of `cult_growlink_now` and `_log` to `cult_rooms` became a trigger: a room or a
  place), read only for one's own facilities (`cult_my_places`). A place has no hourly history (the job's `historyRooms`
  leaves it out, so it never takes the history's budget), no plan (never judged), no alerts and no page. The Overview's Veg
  row shows its site's veg room in the Sensors now cells (else "No veg sensors connected"; blank while the places aren't read),
  each dry room is a row of its own under the Veg row, and a press opens
  the same graph (`ovPlaceCells`, `ovPlaceChart`, `glCellsHTML`, which the flower rooms' cells use too). Each Veg page has a
  Sensors now panel under its title (`vegGlHTML`, drawn again with each read, `vegGlPaint`). "Olympic room 4" stays unmatched
  until it is a flower room in the app.
- **AROYA and Grodan probes in the same tiles** (Gianni, 2026-12-03: "we also need connect arroya for filifera/olympic",
  "grodan is for imperial"; "yes" to the design and to renaming the Overview's "Growlink now" to **Sensors now**). A room's
  AROYA or Grodan row (`cult_substrate_now`) joins its Growlink row (`CM.subMerge`): its probes take the place of Growlink's
  substrate sensors in the VWC, Substrate EC and Substrate temp tiles, the Overview's columns, the 24-hour, 3-day and 7-day
  graphs (each system's log read apart, `subSpanLoad`; the graph's key names the system) and Alerts; a room Growlink doesn't
  read (Olympic Rooms 1-2, 15th St) gets a row of its probes alone. A probe at exactly 0 is dead there too (`GL.DEAD0`).
  Probes are listed zone first. The head says "AROYA · read 4:53 PM" beside Growlink's line; Needs attention names the
  system that stopped (its readings, its job on Gianni's Mac, or this page's read; `sub:` keys). Substrate readings are
  shown, never judged against a plan.
  **AROYA** (live 2026-12-04 for Olympic Rooms 1-3): AROYA's Public API, GET only, key `AROYA_API_KEY` in
  `~/ar-automation/.env` (from AROYA support, saved from the email unseen; it reads the "Wizard Trees Olympic" and "Filifera
  LLC DBA Wizard Trees" facilities; AROYA gives the API as-is, no support). A room's chart (`/public_api/rooms/<id>/chart/`,
  ISO start and end, two days at most a call) gives each zone's soil_moist (VWC), pore_ec (pore EC, what AROYA's screens
  show) and soil_temp every 3 minutes; the job reads the last 30 minutes each run and sends each zone as a row (`per:
  'zone'`, so the page says "AROYA zones"), and on its first runs fills each room's last 7 days as 5-minute averages.
  Olympic's AROYA rooms carry 5 zones as the app's carry 5 tables. **Olympic Rooms 1-2 take their climate from AROYA too**
  (Gianni, 2026-12-04: "yes"; they have no Growlink): air temperature, humidity, VPD and CO2 from AROYA's room series
  (`CLIMATE_ROOMS` in the job; `cult_substrate_log` has temp, hum, vpd and co2 for them), in the same tiles, graphs and
  Overview columns. The page adds a system's climate only for a kind Growlink doesn't read in the room (`GL.CLIMATE`,
  `subMerge`, `subLog`); with no light hours typed for those rooms, their climate is shown, not judged. **25th St isn't mapped**: on 2026-12-04 AROYA served no readings for any
  Filifera room or probe in any window back a year (Olympic's came through); a note asking AROYA support why went into
  Gianni's Drafts. Once it does, check which AROYA room is which app room (AROYA's Filifera has Rooms 1-5; AROYA's air
  temperature against Growlink's 25th readings) before adding them to `ROOM_MAP`.
  **Grodan** (15th St): the GroSens API comes with Imperial's subscription at no cost (Nicholas Ray Flores, Grodan, 2026-12-03),
  but works only on Grodan's bridgeless setup: Imperial still has the old bridge (the new LTE gateway was shipped to Raul in
  September), and Akram Krayem is updating the agreement for the data sharing. A reply putting Raul and Misty on the
  migration day went into Gianni's Drafts 2026-12-04. Not built until then.
- **Equipment runtime and this crop's history** (Gianni, 2026-11-24: "Build both", after mockups of each). Equipment:
  under the tiles, folded to one line by default (remembered on the device, `cult.glEq`), from Growlink's device log as
  the job reads it (`cult_growlink_now.equipment`): a row per kind of device and identical behaviour (an AC's cooling and
  fan share a row, devices whose numbers read the same share one), its hours in the last 24 hours, 48 half hours (grey:
  lights off) and 7 days; devices with no finished run in 7 days are listed apart. Growlink's device log lists only
  finished runs lying wholly inside the window read, up to 8 days a call, so the job reads 3 hours each run, 2 days hourly
  and 8 days daily: a run still going isn't shown, and the page says what the log shows ("logged only 18 min of finished
  runs"), never that a device didn't run. When a reading has been off plan 30 minutes and the kind that would correct it
  (humidity high: dehumidifiers; low: humidifiers; temp high: AC; low: heaters; CO2 low: CO2) logged under 5% of the last
  24 hours (Claude's assumption), its row is amber and the reading's own Needs attention item (which names the plan) gets
  ", and Growlink logged only ..." added. An equipment copy over 20 minutes old (the log couldn't be read) raises nothing
  and is titled with the time its 24 hours end. History: `cult_growlink_hourly` (hourly averages, kept 400 days; the job
  fills the past a week a run per room, least filled first, within 25 calls and 90 seconds a run). Lights on per hour comes
  from Growlink's day/night flag where the room's light schedule is used, else from its light sensor (over 1,000 lux), else
  it isn't known (23rd Rooms 1-3: those hours aren't split or judged). Environment targets shows, under each week's plan,
  this crop's average with the lights on / off and the share of hours off plan (amber over a quarter, said in words on the
  folded line, "so far" for this week), and open it draws temperature and humidity by day against the plan, up to the
  harvest. Read from this week's start while folded, from the flip once opened, 1,000 rows a request (the server's cap),
  the last good copy kept through a failed read. Growlink's history endpoint scrambles several sensors in one call, so it
  is asked for one sensor at a time; only the Growlink room the live save filed under an app room is read.
- **Photos** (Victoria, 2026-12-04: "Can we add photo upload somewhere so the techs can upload pics of the rooms or plants, nugs
  during trim, etc"; Gianni: "they should be able to tag the photo with the room number, grow run, what the pic is [trimmed nugs,
  plants(with name), whole rooms, room zone, ect]"). Each room page has a Photos panel after Tasks (folded at first, Add photos in
  its bar) and the top bar has Photos (`#photos`): every facility's photos by day, newest first, with typable Facility, Room, Run
  and What filters. Add photos has Take photo (a phone's or tablet's camera app; on a computer its camera inside the form, a
  photo a Snap; Gianni, 2026-12-05: "they should probably be able to open their camera from here too") and Choose photos (the
  library or files); the photos add up, × leaves one out. It takes the room (fixed on a room page;
  else a room, or a facility's Veg or Dry room), the grow run (the room's runs as the room page numbers them, each with its start,
  the clone cut, to its end, the trim's last day: "Run 8 · 9/28 to 12/10 · now"; the one in the room by default, the newest
  harvested for Trimmed nugs or Drying; read on the Photos page when the room is picked), what it is (Whole room, Room zone, Plant, Trimmed nugs, Drying,
  Pests or problem, Other), the zone (needed for Room zone), the strain (needed for Plant), the day taken (each photo's own day
  unless one is typed) and a note. Room, What it is, Grow run, Zone and Strain are dropdowns (Gianni, 2026-12-05: "grow run should
  be typable dropdown ... same with zone and strain"): the whole list on a press, narrowed as you type, one open at a time,
  resolved with `pickFrom` (`phCombo`); Run and Zone wait for a room; Strain lists the run's and room's strains first, then the
  facility's (every facility's before a room is picked). Each photo is shrunk on the device to
  2048 px plus a 480 px thumbnail (JPEG, the phone's turn applied, `phShrink`), uploaded to the private `cult-photos` bucket at
  `<facility>/<room or veg or dry>/<uuid>.jpg` (and `_t.jpg`) without overwriting, then recorded (`cult_photo_add`); one that
  fails stays listed and Upload tries it again. A press opens the viewer (the photo, its tags, who added it; arrows step through
  the list shown); whoever added it, or someone who sets up rooms, has Edit tags (`cult_photo_set`) and Remove (hidden, file
  kept, Undo; `cult_photo_delete`). Shown through hour-long signed links. `supabase/cult-photos.sql` (applied from Gianni's Mac):
  the bucket is read and written by anyone who may open the app and has that facility (its first folder); no update or delete
  rules on the files; `cult_photos` rows read like the other tables, a row only for files the caller uploaded. **Anyone who can
  open the app adds photos** (Gianni, 2026-12-05: "Any user should be able to upload photos, but should only be able to see
  photos for their facility"; it was who may check off tasks), and sees only their facilities' photos (admins see all).
  Checked by a rolled-back run as an Olympic grower and an admin (`~/claude-sql/pending/cult-photos-verify.sql`, 19 of 19 on
  2026-12-05). Nothing in Grower view.
  **Urgent** (Gianni, 2026-12-05, of his text to Victoria: "tag the photo as urgent or something like that so when it's uploaded
  all admins get an email notification"): a box on Add photos. Once its photos are uploaded, `cult_photo_alert` makes one
  `cult_photo_alerts` row (the caller's own urgent photos added in the last hour, one facility, never sent before) and
  cult-notify's 'photos' job emails them, attached (10 and 12 MB at most; the rest through the link), to `cult_photo_alert_to()`:
  this app's admins and the BA app's admins of every region who have opened it, never a login removed or deleted here (6 on
  2026-12-05). Its button opens the first photo (`#photos&photo=<id>`, even with the page already open). The job answers pg_net
  at once and sends in the background (`EdgeRuntime.waitUntil`); a send that fails is tried again by `cult_photo_alert_check()`
  (cron `cult-photo-alerts`, every 5 minutes, 4 tries in all, for 6 hours), and when the page's own request fails, Upload sends
  it again. Urgent photos carry an Urgent badge on the grid and in the viewer.
- **Local preview:** on localhost only, `?demo=<file>.json` beside the page reads data from that file with no sign-in.
