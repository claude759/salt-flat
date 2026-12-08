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
  `supabase/functions/pipeline-*/` (the sheet save program and the sync programs), `docs/pipeline.md`
  and this file. Every other app in this repo belongs to someone else. The deploy machinery stays
  Gianni's: `.github/workflows/pipeline-deploy.yml`, `scripts/pipeline-ci/` and `supabase/postgres/`.
- **Before changing anything in this app, read `docs/pipeline.md` in full.** It holds how database and
  program changes go live, how to add a page, where the data comes from, how to try a change before
  pushing, and every decision already made. Add new decisions there, not here.
- **A pipeline push starts the Pipeline deploy job** (step 6: check its run for your commit passed).
  Never put `[skip ci]` in a pipeline commit: it skips the deploy.
- **Nothing private goes in this repo:** the repo and the page are public. Never commit the
  workbook's id, any other file id, a token, a key or an email address.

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
- **What it is:** the flower rooms of the four grows (23rd St, 25th St, 15th St, Olympic), one page per room, plus the
  Overview, Alerts, Notes, Checklists, Trim Yields, Photos and People pages.
- **Who changes it:** Gianni, through his Claude. Its check: `node tests/cult-check.mjs`.
- **Before changing anything in this app, read `docs/cultivation.md` in full.** It holds the data, the jobs that feed
  it, who may see and do what, and every decision already made. Add new decisions there, not here.
- **Its SQL is applied from Gianni's Mac** (`node ~/claude-sql/run-sql-ca.mjs <file>`), never by the Pipeline deploy.
- **Nothing private in the repo or the page:** no floor plans, emails or tokens; seeds and traced maps stay in
  `~/claude-sql/pending/`.
