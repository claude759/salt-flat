# Crew hours page

Moved here from CLAUDE.md on 2026-12-08 (Gianni: "yes to all five" on the agent-harness review: keep each app's notes in its own file, read only when working on that app). CLAUDE.md keeps a short summary that points here. Add new decisions to this file.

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

### Missed hours review (December 18, 2026)

- Apply `supabase/crew-pay-review.sql` with the CA SQL runner and run `supabase/crew-pay-review-verify.sql` (rollback only). The two tables are private. The RPCs use `crew_me()`. Entry and approval users see the all-period review in Manager Timesheets, Crew hours and the CA tracker’s Combined link. Preview, exports and crew totals omit the review. Only an approver can record a resolution with a reason. This does not pay anyone or change time.
- **Manager Timesheets visibility (December 22, 2026).** Apply `supabase/crew-board-alerts.sql` after the review and view setup, then run `supabase/crew-board-alerts-verify.sql` (rollback only). The Crew hours link and alerts are California only. The banner checks Crew hours permissions and the current Timesheets view across pay periods. For missing punches, match one California payroll employee by roster name or alias and check access by company and employee ID or department. Use the roster even when there are no punches. Show crew-only entries and duplicates only in the views that show those crew lines. Ambiguous and unmatched people stay in Crew hours for review. The full evidence and resolution workflow remain in Crew hours.
- Crew hours saves Gusto roster lines as separate paper evidence, including unchecked lines and sheets with no crew pay. Unreadable times and lunches stay unknown. A failed lookup requires a retry. The review rechecks the real CA shifts, including aliases, each time it loads. It looks for a unique identity and a clock-in on the work date with time overlap if the paper times are known. It also checks existing CA tracker manual and photo lines, with a unique exact name fallback for unlinked entries. A matching punch does not prove that every minute was paid. Check the photo if any hours differ.
- A tracker correction marked `gusto-pending:` is awaiting Gusto review. It is distinct from a confirmed `gusto-missed:` payment. Keep the work date, site and evidence. The pending line stays outside paid totals, exports and crew cash. A matching punch or documented resolution clears review. For a confirmed off-cycle payment, reconcile its actual check date and use the off-cycle workflow above. Never pay a pending correction twice.
- Late crew entries compare creation time to the submission (or direct approval) of their assigned pay period. Without a submission, the fallback is Saturday at 11 AM Pacific. For periods before the crew submission workflow began, use payday to avoid flagging usual weekend entries. Review covers tracker paper dates and late entries since November 7, 2026. A correct carry-forward keeps the original work date and removes the late alert. An explicit `[crew pay]` on a crew line keeps the assigned crew team even if a later Gusto roster has the same name. A `[Missed]` note marks a recovered shift in its own open period. Submit and Approve refresh the flags and warn without automatically changing pay.

### Showing included corrections (December 18, 2026)

- Crew hours shows **Corrections included** under the period status, separate from outstanding reviews. It lists shifts carried into a later period and recovered `[Missed]` shifts once each. `[Missed review]` stays out. The dates show when the person worked and which period includes the correction. This does not establish payment. **View line** opens the existing line, restoring its site if hidden. The short note excerpt is for display only and never creates a roster match. Pay comes from the existing authorized period read.
- Apply `supabase/crew-hours-board.sql` with the CA runner. Manager Timesheets uses the same crew view permissions and shows an hours-only summary for the pay periods in view. Only the original work-date rows feed worked hours. The separate `corrections` list omits notes and pay. Authorized entry and approval users can follow `crew-hours.html?period=YYYY-MM-DD#corrections` to the matching period.
- The CA tracker marks the original line with **Correction** and the assigned period in Combined, its printout and both shift logs. These displays leave submissions, approvals, exports and pay calculations unchanged.

### Showing two names for one person (December 18, 2026)

- Use `timesheet_display_names` from `supabase/crew-hours-board.sql` for a confirmed display name such as `Primary Name (Other Name)`. Set the labels privately by roster ID, company and employee UUID, or the ID and original name of an unlinked shift. Recheck before adding a label for a new record. An edited or reassigned manual line loses its old label. Label reads use the source records’ access rules. Crew board responses include only the display text alongside the existing line.
- The full label is visible on Crew hours, the CA tracker and Manager Timesheets. Manager Timesheets can find either name. Keep the original stored names and grouping keys. Do not add a payroll alias, infer identity from a note or merge crew pay with Gusto to change the display.

### Repeated crew shifts (December 19, 2026)

- Apply `supabase/crew-duplicate-guard.sql` and `supabase/crew-pay-review.sql` after the crew hours and crew view setup. Use the CA SQL runner and run the two matching `-verify.sql` files. Both tests roll back. Deploy the SQL before the pages.
- An exact repeat has the same work date and clock times on two individual CA crew lines. Match by roster ID, or by both normalized name fields when either ID is missing. A different lunch, site, uploaded photo or assigned period cannot make an identical interval payable twice. Distinct roster IDs sharing a name need review. Group entries, Gusto rows and adjacent split shifts stay separate.
- Crew hours rechecks saved lines before saving or changing hours. CA Labor checks selected photo lines against each other and the log. The database also checks inserts and edits, serializing writes for the work date under the app’s read committed isolation. No automatic deletion or adjustment. In Crew hours, Remove verifies the selected line and any known conflicting lines together so a second manager cannot remove the last copy from an outdated list.
- The authorized pay review compares work dates across sites and pay periods from November 7, 2026, including earlier shifts carried into those periods. Compare both lines and their sheets. An exact repeat blocks submission and approval in either affected period until corrected. For partial overlaps or different roster records, an approver can keep both with a reason. Changed evidence reopens the alert. Refresh also reloads the lines and totals.
- Two photo entries for the same person and work interval also count as a repeat across team changes. Compare shift data even when the files differ. This check excludes Gusto imports and special `gusto-` corrections.

### Failed sheet reads and first Gusto day (December 19, 2026)

- If the photo uploads but the reader fails or finds no lines, keep the upload attached for manual entry. **View sheet** opens the original. Enter every name, including Gusto employees. The tracker keeps its photo reference and photo duplicate checks, with a note that the lines were typed. A failed upload has no attachment. Retry the upload or enter the names manually. Picking a site or day keeps the open sheet. Finish or discard it before starting another.
- Crew Hours refreshes the roster when checking a sheet. For an active roster member starting on Gusto on that work date, the page asks about them only if their name is missing from the sheet and no matching clock-in was found. Answer before saving. **Add for review** creates an unchecked Gusto line on the sheet. Saving sends the line through the existing missing-punch review. **Not on this sheet** applies only to this sheet, day and site. Neither choice adds hours to crew pay or edits Gusto.
- Leave unknown times and lunch minutes blank on Gusto lines. Crew pay lines still need both times and a lunch value. Enter 0 explicitly for no lunch.
