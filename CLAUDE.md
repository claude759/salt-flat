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
- **Uploaded (non-Gusto) workers are $25/hr.**
- **Gusto workers are priced by date.** Each shift uses the rate Gusto had in effect on the day it was
  worked, so a raise never re-costs earlier days. The roster's rate follows Gusto by itself; no one
  needs to type rates in. A roster rate Gusto never paid that person overrides Gusto for their shifts.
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
- **What it is:** the deleaf crew's hours that aren't on Gusto (Norma's Team), entered by Diana and Norma from photos of
  the sign-in sheets, submitted once a pay period and approved by Gianni. The lines are the CA tracker's own
  `distro_shifts` rows, so they also show in `labor-calculator.html` and in the Timesheet app's crew views.
- **Before changing anything in this page, or the crew lines it feeds in the CA tracker or the Timesheet app, read
  `docs/crew-hours.md` in full.** It holds the data, who may enter and approve, the emails, the Timesheet app views,
  days Gusto paid off-cycle, pay, and every rule already decided. Add new decisions there, not here.
- **Its SQL is applied from Gianni's Mac** (`node ~/claude-sql/run-sql-ca.mjs <file>`), never by the Pipeline deploy.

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
