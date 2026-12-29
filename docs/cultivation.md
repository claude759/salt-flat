# Cultivation app

Moved here from CLAUDE.md on 2026-12-08 (Gianni: "yes" to keeping each app's notes in its own file, read only when working on that app). CLAUDE.md keeps a short summary that points here. Add new decisions to this file.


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
    went into flower, so a harvest never moves a crop's flip). Written on each facility's turn by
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
  - `supabase/cult-schedule.sql` follows `cultivation.sql`. Schedule approvals use `cult_schedule_revision()`,
    `cult_schedule_apply()` and `cult_schedule_restore()`. Only people with room setup access to every room
    in an approval can read its `cult_schedule_changes` row or restore it. Veg Schedule saves a clone cut or a
    transplant through the same two (2026-12-23, below).
  - `cult_metrc_veg` and `cult_metrc_veg_meta` (`supabase/cult-veg.sql`, applied from Gianni's Mac): what each license has
    in veg now, by Metrc location, kind ('clones': active plant batches, counted untagged; 'plants': tagged plants still in
    veg), strain and planted day. Written on the same turn by `~/ar-automation/cult-veg-sync.mjs` (run by cult-metrc-sync.sh
    after the plant job; its own store `data/cult/veg-store.json` and windows, backfill 120 days, tests
    `test-cult-veg.mjs`) through the token-gated `cult_metrc_veg_save()`. A tagged veg plant counts until the plant job
    has a newer copy of it (in flower, harvested or destroyed). Mothers are flowering plants in a mom location, so they
    come from `cult_metrc_plants`.
  - `cult_metrc_tags`, `cult_metrc_pbatches` and `cult_metrc_trace_meta` (`supabase/cult-hunt-metrc.sql`, applied from
    Gianni's Mac 2026-12-10): every tagged plant the jobs have seen at the four licenses (tag, strain, location, phase,
    planted, flowering, harvested and destroyed days, its plant batch, Metrc's harvest Id, its wet grams, its destroy note)
    and every plant batch (name, strain, type, location, planted, `src`: the source plant the crew entered, untagged,
    tagged and destroyed counts). Row security on, no policies, revoked from everyone: nobody reads them directly. Written
    on the same turn by `~/ar-automation/cult-trace-sync.mjs` (third in cult-metrc-sync.sh; its own store
    `data/cult/trace-store.json`, windows and sent signatures; read-only, the shared Metrc lock, at most 100 calls a run;
    tests `test-cult-trace.mjs`) through the token-gated `cult_metrc_trace_save()` (an older copy never overwrites a newer
    one). The plant and veg jobs keep a pheno's harvest Id, wet grams, destroy note, batch and the batch's source plant for
    it. Read only through `cult_hunt_metrc(p_hunt)` (signed in, the hunt's facility): the plants under the hunt's Metrc
    names (600 at most) and each live pheno's own plants, and for each pheno's tag and mom's tag the clone batches cut from
    it 4 deep (with the batch its source plant was in), their plants grouped by batch, location, flowering day and state,
    and the harvests they went into (`pipeline_harvests` by Metrc Id). History back to 2026-03-01 at 25th and 15th was
    read once on 2026-12-10 (about 1,350 Metrc calls).
  - Each room's harvests and trims come through `cult_room_history(p_room)` (end of `supabase/cultivation.sql`, owned by
    postgres): the room's Metrc harvests from `pipeline_harvests` (hourly outside the overnight pause) and its trim sheet lines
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
  - `cult_strains`, `cult_hunts`, `cult_phenos` and `cult_strain_edits` (`supabase/cult-strains.sql`, applied from Gianni's
    Mac 2026-12-10): the strain catalog (name, Metrc code, cross, finish weeks, status: heavy or light rotation, seasonal,
    breeding, testing or kill, other names, notes), the pheno hunts (a cross popped from seed at a facility: seeds popped,
    how many sprouted (`sprouted`, added 2026-12-10 in `supabase/cult-hunt-trace.sql`: only with the seeds popped, never
    more), popped day, the Metrc names its plants go by, active or done, notes) and their phenos (a numbered seedling: growing, rerun,
    fast track, keeper or kill, notes, the catalog strain a keeper became). Read-only tables (the catalog for any viewer, a
    hunt and its phenos only at the reader's facilities, removed rows only for those who may put them back), written only
    through `cult_strain_save()` and `cult_strain_delete(p_id, p_restore)` (room setup, `cult_can_edit`), and
    `cult_hunt_save()`, `cult_hunt_delete()`, `cult_pheno_save()`, `cult_pheno_number(p_hunt, p_from, p_to)` and
    `cult_pheno_delete()` (check off at that facility, `cult_can_work`). Every add, change, removal and put-back keeps
    before and after, who and when, in `cult_strain_edits` (no rules: read from Gianni's Mac). Seeded from the sheet's
    GENETICS 3.0 tab (59 strains, 30 hunts, 59 phenos, `created_by` 'sheet') by `~/claude-sql/pending/cult-strains-seed.sql`,
    never in this repo.
  - `cult_phenos`' `tag` (the seedling's Metrc plant tag, `^1A4[0-9A-Z]{21}$`), `mom_tag` (its mom's Metrc tag; a plant is
    one live pheno's seedling or mom, never two), `cloned` (the
    day its clones were cut), `mom_loc` (where its mom lives) and `called` (the day of its call), and `cult_pheno_runs` (each
    time a pheno flowered: run 1 the seedling run, 2 on its reruns and fast tracks; where, plants, into flower, harvested,
    `dry_g`, `thc`, `terps`, `test` in words) (`supabase/cult-hunt-trace.sql`, applied from Gianni's Mac 2026-12-10). Read
    like the phenos; written only through `cult_pheno_save()`, `cult_pheno_run_save()` and `cult_pheno_run_delete(p_id,
    p_restore)` (check off at that facility). `cult_strain_edits` takes kind 'run'; `cult_hunt_history(p_hunt)` lists a
    hunt's changes (itself, its phenos, their runs) to those who record hunts there, and `cult_hunt_restore(p_edit)` saves
    one back through those saves. The room runs keep `cult_run_save(p_room, p_run)` and `cult_run_delete(p_room, p_key)`:
    the file's first version named the pheno run functions `cult_run_save(jsonb)` and `cult_run_delete(bigint, boolean)`,
    and drops those two.
  - `cult_lab_results()` (`supabase/cult-hunt-labs.sql`, applied from Gianni's Mac 2026-12-10): the lab's results for a
    hunt's Test step, read-only, signed in (`cult_can_view`). It hands over the Excelbis COAs the Production Pipeline's
    hourly job (`~/ar-automation/pipeline-labs-sync.mjs`) already reads from the e-mails into `pipeline_batch_labs`
    (sample id, strain, type, batch, collected, completed, result, THC, total cannabinoids), only the facilities the reader
    sees: a flower sample's batch number ends in its facility's letter (`F1-102926-TB-F`: 25th Room 1, harvested 10/29/26,
    Tidebanger; `FB-MM-111726-I`, the strain and day either way round), a pre-roll's carries it after its day
    (`TB-91526-F-5PK`), and one with none (a vape, `BF11526-AIO`) shows to everyone the app lets in. No job of its own.
  - `cult_veg_maps` and `cult_veg_map_edits` (`supabase/cult-veg-maps.sql`, applied from Gianni's Mac 2026-12-10): a veg
    room's map, one row per room (`<site>-<name>`: 23rd's veg and moms room and its clone room, the veg rooms of 15th, 25th
    and Olympic), with the Metrc locations it holds, its layout in feet (outline, doors, tables, and the floor its clones
    fill when no tables are drawn) and which strains the crew put on which table (`placements`, `[{t, s}]`, `s` 'Moms' for
    a moms table). Read only at the reader's facilities, written only through `cult_veg_map_set(p_id, p_tables,
    p_placements)` and `cult_veg_map_restore(p_id, p_edit)` (room setup, `cult_can_edit`, at that facility by
    `cult_scope_guard`); the outline and doors never change from the page, and a table keeps the lights traced for it.
    Every save and restore keeps the tables and placements before and after, who and when, in `cult_veg_map_edits`.
    Traced from the premises diagrams (23rd: 9/23/26; 15th: 10/30/26, page 2; 25th: approved 10/30/26; Olympic: the
    lighting sheet E4.12, 11/10/26) into `~/claude-sql/pending/cult-veg-maps-seed.sql`, never in this repo.
  - The seed (rooms, targets, tasks and zones from the sheet's room tabs, strain names from its GENETICS 3.0 tab) and the
    traced maps live in `~/claude-sql/pending/cult-seed.sql` and `cult-layouts.sql`, never in this repo: no floor plans,
    emails or tokens in the public repo or page.

## Decisions already made (add new ones here)

- **An open page takes a new version by itself** (Gianni, 2026-12-28, "Fix all three": tabs left open kept the version, and
  its dates, they were opened with; his showed 23rd Room 1's flip two days off after that morning's update). The page asks
  the site for itself (`verAsk`: `fetch(location.pathname)`, revalidated) a minute after it opens, every 10 minutes in front,
  and on coming back to it after 5 away. When its script or its styles (`<style id="page-css">`) differ from the running
  ones it opens again: at once on coming back, else after 2 minutes untouched, in the background too once it knows
  of one. `verFree` holds it back: a form, card, photo or evaluation open, something typed and not saved (a search word
  doesn't count), a Notes line or save on its way, an unsaved Schedule preview, an Undo up, a temporary password showing, the
  Timesheets page, or a request that saves or renews the sign-in (`netFetch` counts them). **A new form, or anything else
  that a refresh would lose, goes in `formOpen` or `verFree`.** It asks once more right before opening (never into a lost
  connection), opens one version at most twice an hour, keeps the scroll, and drops the address's one-time parts
  (`&nextrun`, `&metrc`, `&zone=3`...). Every push reaches the open tabs within minutes, so a broken one does too. A tab from
  before 12/28 needs one last refresh by hand. Compare the page's words, never the ETag: every push to the repo changes that.
- **Metrc rotation (2026-12-21).** Check one site every 15 minutes from 4 AM to midnight Pacific.
  Each hour starts with 23rd St, followed by 25th St at :15, 15th St at :30 and Olympic at :45.
  Keep plant, veg and trace reads on the same site even if a job has to wait. Keep the other
  sites' timestamps intact. Each site resumes from its previous Metrc window after the overnight pause.
  Distro Pipeline checks for harvest updates hourly during the same hours.
- **Last Metrc checks (2026-12-21).** The button beside Refresh shows the facility and latest successful
  check in Pacific time. Follow the selected facility, room or hunt. Show the date for earlier days.
  Open the button to see flower and veg times separately for each facility the viewer can access,
  along with the hourly schedule and any delays. Use the two Metrc tables' `synced_at` values even
  when no plants changed. Read only the saved timestamps and notes when opening the panel.
  Keep status reads separate from the data used by alerts. Refresh still reloads the database copy.

- **Evaluations and rerun follow-ups (2026-12-15).** On the reviewer screen, show ready samples,
  scores that need a decision, finished decisions and other samples. Use a recorded harvest on
  an individual run for readiness. Never infer a sample from a room total or a planned date.
  Evaluate opens the score sheet or a decision-only review. Keep each run's scores separate.
  A score can be corrected after explicit replacement approval. Choosing another run clears
  prefilled scores. A decision alone preserves the scores and original sheet.
  - Apply `supabase/cult-eval-drafts.sql` after `cult-eval-sheets.sql`. Unconfirmed reviews,
    photos and holds autosave privately. Limit access to the same signed-in owner with the same
    role and coverage of the original sites. Reject stale revisions. On resume check live versions
    and renew approval for replacements, changed decisions, new numbers and dry weights.
    `cult_eval_finish` uses the existing audited saves and retires the confirmed part in the same
    transaction. A failure leaves the draft intact. Show a receipt and keep held samples available.
  - A dated Rerun or Fast track with a missing mom tag appears at the top of Nick & Liz by stage,
    even when the same hunt has a different next step for someone else. Keep pending checks separate.
    Show linked reruns in a collapsed section. Refresh the visible team list every 30 seconds and
    on return when idle. No messages, reservations or automatic tag assignments.
  - Save & next and Skip walk the visible tag requests at the selected facility. Keep skipped and
    incomplete requests open. Only update the selected label's missing fields after checking the
    current hunt, number, site and version under lock. Use the usual pheno save and history.

- **Nick & Liz (2026-12-15).** On Pheno hunts, the Nick & Liz tab (`#strains&hunts&vegTeam`) shows
  the current start, number and tag requests for visible active hunts using the same checks as Drafts.
  Keep pending data checks separate. The actions open the fields directly. Review a possible rerun
  before entering labels. Tag actions only save the supplied missing tags for the selected number.
  Keep invalid endings visible until corrected. The tab grants no access and sends no messages.
  Find includes hunt notes for short names that do not yet have an official Metrc alias.
  New hunts need a facility choice when several are available and none is selected. Review active
  same-site cross or alias matches before creating another record. Confirm changes of facility.
  Start numbering with one label. Preview the range and skip existing numbers. Use Put back for
  removed records to retain their history. Never derive the last label from a plant or seed count.

- **Open a pheno stage where the work happens (2026-12-14).** The entire stage tile is a button for editors.
  Cross, Seeds and Pop focus the matching hunt field. Number opens the range for review before adding.
  Clone through Test open the relevant sample or run field. Ask which sample when the run has several.
  Evaluation opens the first recorded scorecard with a switcher for the other samples on that run.
  When none are scored, offer scoring to editors. Keeper opens the relevant keeper link or evaluation.
  Keep the same run when opening from the board, calendar or individual pheno. Leave forecasts as previews,
  source observations read-only and shared trim estimates separate from individual weights. Keep existing
  permissions and save history. Viewers can inspect recorded evaluations without getting edit controls.

- **Pheno evaluations** (2026-12-14). Step 10 is Evaluation. Use Evaluations & scores on the hunt list
  and calendar, and Pheno evaluations for the reviewer page. Earlier references to a pheno call mean
  the same decision. Keep the stored keys, dates, permissions, scores and original evidence unchanged.

- **The Wizard Trees logo** (Gianni, 2026-12-10: "can we add our wizard trees logo somwhere? Show me a mockup first", then
  "both"): in the top bar in place of the green leaf, and above "Cultivation" on the sign-in card (every gate screen). It is
  the onboarding letters' `logo.png` with its white background made see-through (its own white outline kept), 312px tall
  and 32 colours, inlined once in the CSS (`.wt-logo`), so it reads in the light and dark looks. The browser tab icon stays
  the leaf: the logo can't be read that small.
- **The owner resets admins' passwords on People** (Gianni, 2026-12-10, after an admin forgot his password and his row had no
  Reset password: "yes" to "Reset password on admin rows of People, for you only? You can already do this in the BA app"). An
  address in `cult_pw_owners` (`supabase/cult-owner-reset.sql`; the address is set from his Mac, never in this repo) counts
  while its login is the BA app's admin of every region (`profiles.role` 'admin', no region, active), who can already set any
  password in the BA app, so it adds no power. For them People shows Reset password on admin rows too (`cult_pw_owner()`,
  asked with `cult_people_list`; a failed read hides it), and cult-account's reset (`cult_pw_owner_of`, asked about the caller)
  skips `keepPassword` and the People listing, so admins' and timesheet logins' passwords included; never their own row or
  login. Everyone else's rules are unchanged.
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
  Once Metrc is corrected the zone goes back to its own strain by itself (not onto one another zone holds).
  **Edit zones lists Metrc's strains on no zone** (Raul, 2026-12-29, 23rd Room 3: "the last strain magic mirror 4 it's not in
  the room. I'm trying to delete but when i click edit it won't show at all"; Metrc had zone 3's 36 Magic Mirror 7 as Magic
  Mirror 4, and only the zones' own rows were in the form). Under the rows, once a strain is typed, each has Same plants as
  (typable, the zone strains Metrc doesn't have here: it fills those rows' In Metrc as) and Add to a zone (a row for it).
  Metrc's plants are never deleted here. In Metrc as sits under its row when set, on phones and windows under 1,180px.
- **Flip date.** A crop is every day plants went into flower in the room (in flower now, or harvested since), cut where
  more than 3 weeks pass with none; Metrc's flip is the crop's first day that moved at least 10% of it. The room's own date
  (`cult_rooms.flip_date`) wins while it is within 3 weeks of Metrc's. Further off: before it, it is from an
  earlier cycle; after it, it is the next cycle's flip, used once Metrc has nothing left in flower there. Day N is
  flip + N - 1 (the sheet's count); harvest is day `harvest_day` (63, 58 or 56 by room); environment week k is days
  7k-6 to 7k. A harvested room shows Harvested for 3 weeks (trim and the last tasks), then Empty.
- **Flips are entered in the app** (Scott, 2026-12-28, after Victoria found trim dates that differed from the growers'
  sheet: "It's always gonna be a bit off if we are pulling from multiple places let's just have it entered in the app"; Gianni:
  "metrc data is usually wrong where dates are concerned"). Nothing reads the growers' sheet: its flips were copied in once,
  11/24, and its last five once more on 12/28 at Gianni's yes (15th Room A 12/4, 23rd Room 2 10/31 and Room 3 12/10, 25th
  Room 2 12/11, Olympic Room 3 12/1). Don't add a job that reads it.
  - **A flip entered on the run's plan counts too** (`cult_runs.flip_on`): with no date of the room's own for this crop, the
    plan's nearest Metrc's, within 3 weeks. Until 12/28 Metrc's replaced it once the plants showed there (23rd Room 1: Scott's
    12/22, entered 12/21, lost to Metrc's 12/24). It must have been entered as the room was loaded (`flip_at`, set only when
    the day itself is saved): at most 7 days before its day (`FLIP_AHEAD`), and one later than Metrc's first day only once
    Metrc had the plants. A flip planned weeks ahead is still only the plan, so the app asks for the real one. A plan never
    starts a round before Metrc has plants (`planEntered`).
  - **No flip entered: the app asks.** Dates then run on Metrc's and show "≈" (`CM.flipGuess`: Overview, Cult Schedule, Next
    trims, the room's line and run card, door sheet, the evaluators' schedule), with "Flip date needed" (`CM.flipNeed`) on the
    Overview, Cult Schedule and the room's line, and as a room setup item in Alerts and Needs attention (not emailed). It
    opens the date box for whoever can set up rooms and is only words for a site's growers. Cult Schedule won't move the
    start of a run whose flip isn't the room's own date.
  - **The date box** (`flipPop`) opens empty until one is entered, with Metrc's days above it. More than 3 weeks before Metrc's
    is refused; more than 3 weeks after goes on the next run's plan (`nextFlipSet`). Every save can be undone. The plan form of
    the run in the room edits the same date.
  - **History:** every change of a room's date or a plan's flip is in History & restore (`cult_task_changes`, `cal` and `run`),
    who and when. A date moved on Cult Schedule is only in its own approvals (`cult.schedule_save` keeps it out of the other).
- **Room maps** are in feet, as drawn: 23rd from the 12/5/25 premises and lighting diagram, Olympic from lighting sheet
  E4.12 (11/10/26, each fixture LED or HPS), 15th from the 10/30/26 premises diagram, 25th from the 10/30/26 approved
  diagram's canopy notes (its tables are not drawn, so they are placed to scale). Dots are Metrc's plants on their zone.
  23rd Room 1's diagram draws five rows, but the room has four benches (Raul, 2026-12-29: "there's only 4 benches. Can we
  delete the 5th table please"). The fifth, by the door, is off the map and out of the room's lights by table
  (`fixture_counts`, 14/14/15/15); it is kept as it was in `layout.removed`. Don't trace it back in.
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
  Check off tasks and checklists (`can_work`: ticks, notes, moves, one-off tasks, runoff, the crew questions, reopening a submitted checklist), Change room
  setup (`can_setup`, which includes checking off: targets, task calendar, zones, map, dates, runs, veg schedule, strain
  names), Edit checklists (`can_lists`: the shared opening and closing templates, and Restore in a checklist's History), See Trim Yields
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
- **Alerts that don't build up** (Gianni, 2026-12-09: "63 alerts is too many, we need to figure out a way to get employees to
  actually address these so they don't build up"; "Yes, build all" to the three parts below). Of the 63, 52 were runoff tasks:
  the runoff check makes one for each reading out of range, so a zone out of range all week was a task a day.
  - **One runoff alert a zone** (`CM.roReplace`, applied to every room's tasks in `roomView`): only each zone's newest runoff
    task counts; an older one not marked complete is replaced (status 'past', "Replaced by the <day> reading", no buttons), and
    a reading back in range replaces it too, so it closes itself. The alert is dated from the first reading out of range in a
    row (back to a reading in range, or a task of the zone marked complete or skipped) and says "(N readings in a row)". The
    zone comes from the task's words (`CM.roZone`). The database's tasks and emails are unchanged.
  - **Open alerts on Notes**: today's list of each facility starts with its open alerts (`ntAlertsHTML`), oldest first, with
    the room, since when (amber after 2 days) and the alert's own buttons. Only what its growers handle (`crewAlerts`, `CREW_K`:
    tasks not marked complete, runoff, Growlink, veg; never room setup items, never `glsys` (an app job or read that stopped),
    never what was set aside).
  - **End-of-day email** (`supabase/cult-alert-digest.sql`, applied from Gianni's Mac; cult-notify job 'digest'): the page keeps
    each room's crew list in `cult_alert_live` (`cult_alert_live_set`, by anyone who may check off tasks there, never Grower view
    or a veg-only login, once Growlink is read, when it changes and every 30 minutes). Every 15 minutes
    `cult_alert_digest_check()` sends each facility's day once from 4:30 PM Los Angeles (`cult_alert_digest_settings.at_time`;
    `emails_from` 2026-12-10, null: off; `cult_alert_digest_log`): to its growers (`cult_notes_growers`), copying
    `cult_alert_digest_recipients` rows not marked late (Gianni), and the late ones (Raul) when an alert not in progress has been
    open more than `late_days` (2). Nothing open: nothing sent. Recipients are set from his Mac
    (`~/claude-sql/pending/cult-alert-digest-people.sql`), never in this repo.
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
  `cult_is_admin`): Add a person (name and @wizardtrees.com email; an outside address only when already marked `guest`, below) through the `cult-account` edge function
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
  isn't offered on an admin's row, except to the owner (below). A universal BA-app admin can still set any password (the trade-off he chose). The real off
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
  (Metrc's PlantedDate, the day clones were entered, a few days after the real cut); its transplant 21 days before the
  harvest that empties the room for it (its flip less the turnover days: `CM.vegIn`; Metrc has no transplant day; worked
  out, shown "≈"; it was 14 days after the cut until 2026-12-23, below); its dry and trim from the trim sheets. The next run flips on this harvest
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
  shown and on Refresh. Until 2026-12-09 (**the tracker's look**, below) every Overview table had the site in its own cell
  spanning its rooms, and the sheet's colours (`--ov-*`, which the other pages kept until the same day's restyle, below): lavender headers and sites, a date to come pale yellow, done green with a check (struck through until 2026-12-03), today or late red,
  tomorrow orange, ACTION red, task rows banded by date; the dark look keeps the hues, darker. Off-plan Growlink cells
  were amber, as on the room page. The Lights cell is green while Growlink's schedule has the lights on and red while off (Gianni,
  same day: "maybe on in green and off in red?"). **One line per room** (Gianni, same day: "I want the next dates and growlink data on a
  single line"): a Rooms table, Next dates and Growlink now as two header groups (`ovRoomsHTML`; a table per facility since
  2026-12-09), redrawn whole when Growlink is read again. **Every room of a site with a room switched on is listed** (Gianni, same day, of 25th Rooms 2 and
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
  **Skip** (Gianni, 2026-12-08: "let's add a skip button for any task that removes it from this list but we should be able to
  see it somewhere else as a skipped task and who skipped it", of old 12/5 runoff and ACTION rows): admins (`canSkip`: not in
  Grower view) have Skip on every open task: a room's calendar tasks and one-offs (runoff-flag ACTION tasks too; `taskBtns`,
  `progTask` with `data-skip`, status skipped in `cult_task_done`), the Overview's and a room's runoff days (`roSkipSet`,
  `RUNOFF|<day>`), veg schedule tasks (`vegTaskRow`, `vegProg`) and Notes tasks (`ntActs`; status skipped in
  `cult_notes_tasks` and `cult_notes_daily`, `supabase/cult-notes.sql`, applied from Gianni's Mac; only `cult_admin_of` may
  skip there). A skipped task leaves Still open and shows under All as "Skipped by <name> · <when>" with an Undo for anyone who
  may check off tasks; the Overview's earlier days read skipped Notes tasks as well as done ones. A skipped Notes task doesn't
  roll over, counts as closed in the Send to team email and the rollover job (`cult-notify`), and doesn't count as a day's
  work done (`cult_notes_done_days`). A skipped runoff-flag task clears its alert, as done does.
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
  **A reading with none now still opens its history** (Gianni, 2026-12-09: "even if 25th room 2 substrt ec sensor is
  offline, I should be able to click it for historical data and see when it went off"): on the Overview and the Veg
  page a "–" (no live value: a dead probe, one out of the media, or no sensor listed) opens the graph like any reading,
  for a sensor the room lists or a kind one of its systems reads (Growlink, or the room's AROYA or Grodan for a
  substrate kind, `ovOwn`); the room page's "--" tiles already opened it. When the reading isn't coming in now, the graph
  says when it stopped (`lastOf`): its last good value (`CM.glLast`: a substrate 0 is a dead probe, VWC under 2% out of
  the media) from the log already read, else one read of the room's newest good row (`S.ovLast`, again after 5 minutes).
  In the range: a red dashed line marked stopped, "No reading since ..." in the key and "last" in place of "now". Before
  it: "Last reading Tue 12/8 11:49 AM (0.42 mS/cm)", or that the system has logged none there. 25th Room 2's EC stopped
  12/8 at 11:49 AM, when its VWC fell from 27% to under 5% in 15 minutes (the probes out of the media).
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
  panel). Each site in Rooms ends with a Veg row (a button, with clones, strains, moms and the oldest batch in its
  pill, `vegSum`; then the veg room's sensors, below, else "No veg sensors connected"). It opens the site's Veg room, `#veg=<site>` (`renderVeg`, not a `cult_rooms` row): totals, then
  a panel per Metrc veg location with a row per strain (clones, tagged, moms, cut days, the oldest batch's age) and Goes
  to, the flower rooms whose planned runs (not passed) name the strain (`CM.vegView`, the rooms' `cult_runs`). Read on
  open, after 10 minutes and on Refresh (`ovVegLoad`). Metrc's veg is read only, like every Metrc number.
- **Top buttons and the Overview's filter** (Gianni, 2026-11-27: "Up at the very top I just want buttons for Overview and
  Trim Yields", replacing the typable page selector of the same day; "Right here I want buttons for All, 25th, 23rd, 15th,
  Olympic, Veg Only that filter the overview"). The top bar has Overview and Trim Yields (`#topnav`, the page shown
  pressed); rooms and Veg rooms open from the Overview. The Overview's header has All | 25th | 23rd | 15th | Olympic | Veg
  Only (`OVF`, `S.ovf`, kept on the device as `cult.ovf`): a facility shows only its rooms in every part (Rooms, Tasks,
  Next trims; `ovShown`), Veg Only shows every facility's veg (`allVegHTML`: the veg rooms' sensors first, in one table like
  each Veg page's Sensors now (Gianni, 2026-12-10, of Veg Only: "Why does this not show any veg sensor?"), then Metrc's
  veg, clone cuts, veg tasks of the next 30 days), which was the All Veg page (`#allveg` opens it). Veg Only is a filter
  anyone can pick (kept on the device), not a view of its own for the veg people.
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
  **Who each alert is for** (Gianni, 2026-12-10: "can we make it more clear who these alerts belong to?"): a For column on
  Alerts' table (`alFor`). What the growers handle (`CREW_K`: tasks, runoff, Growlink, veg) names that facility's growers;
  room setup items name the people the harvest emails go to (Raul); an app job or read that stopped (`glsys`) is Gianni's.
  Names come from `cult_alert_owners()` (`supabase/cult-alert-digest.sql`, applied from Gianni's Mac: `cult_notes_growers` of
  the caller's facilities and the active `cult_harvest_recipients`, names only), read at most every 10 minutes; unread, it
  says "25th growers" or "Room setup".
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
  item, who checked it and when, and what wasn't checked, once a submit (`cult_checklist_mail_log`). **Reopen, History and Restore**
  (Gianni, 2026-12-09: "Yes, let them" to growers reopening their own facility's submitted lists, then "but we should keep a
  history of changes so we can always restore to a previous point"): anyone who may check off at the list's facility can
  Reopen it (`cult_checklist_reopen`; editors only before; its email goes again on the next submit). Every change to a list
  is kept in `cult_checklist_changes` by triggers on the lists and their checks: each check, uncheck and note (the item's
  row before and after), each submit and reopen (the list's status, note and submit before and after) and each restore,
  with who and when. Whoever sees the list reads it: History, beside the status line, newest first, with how many were
  checked at each submit. The status line says who submitted it, and who reopened or restored it last (or who started it).
  An editor (Edit checklists, and admins) can Restore any point but the latest (`cult_checklist_restore`, their own
  facilities): each item changed since takes its row from before the first of those changes (who checked it and when
  included) and the list its status, note and submit, so it looks exactly as it did then; the restore is itself a change,
  so it can be undone the same way. A restore sends no email; a list put back open emails again on its next submit. A list
  submitted before the history began (12/9) shows that submit at the bottom of its History, where Restore puts it back as
  submitted. Applied from Gianni's Mac (`~/claude-sql/pending/cult-checklist-history.sql`, the same text as
  `supabase/cult-checklists.sql`), checked with a rolled-back run as a 15th St grower, an Olympic grower and an admin
  (`cult-checklist-history-verify.sql`, 18 of 18). An editor can also Edit checklist (`cult_checklist_template_set`: title,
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
  `cult_notes_person_add`, `cult_notes_person_set`; `supabase/cult-notes.sql`, applied from Gianni's Mac). **Crew list**
  (2026-12-09): a button at the right of the bar lists the names @ offers; Take off removes one added by mistake or of someone
  who left (lines that name it keep it), Put back (or typing it with @ again) returns it, and who did it and when is kept. **No notifications** (Gianni, same day:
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
  facility first and picked, each room, Veg, Dry room). A room adds a room task as before (Once or Weekly, or Every cycle for who
  may set up rooms). Whole facility, Veg or Dry room adds a task to that facility's Notes list for the due day (today to a year
  ahead, 2 weeks for Every day, `cult_note_add`), so it is one of the Overview's "Whole facility" rows: its Kind box becomes
  Section (Flower tasks, Veg tasks for the veg, To fix / build) and Repeat is Once, Every day or Weekly. Adding one turns the
  Daily tasks switch on for the visit. A room page's Add a task still adds to its own room.
- **Added tasks: from the schedules, weekly, undone** (Gianni, 2026-12-23, of Veg Schedule: "I feel like we should have a add
  button? what if they want to add something directly here? and then that thing will show up on tasks lists and other places it
  might be needed", then "Can we try to predict whatever features they might need so they can handle all the scheduling and task
  themselves without having to ask me for stuff"). Whoever checks off tasks can add one; the same form (`addTaskPop`) everywhere.
  - **Where.** Add a task at the top of both schedules, on a day's and a facility's card, a press on an empty day of a line (that
    room and day filled in; a drag is not a press), each site's Veg page and the Overview's Veg list.
  - **How often.** Once; Weekly (every 1 to 12 weeks to a last date, a row for each date sharing `series`, 60 at most); Every
    cycle (room setup only): the room's calendar, or its veg calendar when the day picked is in one of its rounds of veg on Veg
    Schedule. An every-cycle entry carries `add`, `from` (not before that date), `veg` (it is the veg's, whatever its words say)
    and `hv` (which side of the harvest it is on, when the calendar's harvest day isn't the room's); both calendar editors keep
    them (`calKeep`). It can't start with FLIP, HARVEST, TRIM, TRANSPLANT or CUT CLONES when the calendar has that task: the
    app works its dates out from those words.
  - **Where it shows.** The task lists there already were (Overview, room page, Notes, Veg page) and one schedule: Veg Schedule
    for the veg's (added there, or veg words), Cult Schedule for the rest (`CM.addedWork`, `CM.facilityWork`). On a schedule: a
    square on its day with its words beside it, under the room's bars, or on a line of the facility's own below its rooms (Veg
    room there, Whole facility and Dry room here). Every date is drawn; the lists show a weekly one's next date still to do,
    with the late, started and done ones (`CM.nextOfSeries`). The runoff check's tasks and the calendars' own are not drawn. Tasks
    is one of the stage buttons above the timeline.
  - A facility's task added for its day (`cult_notes_tasks.dated`) is tagged TASK, stays listed until done, can move to another
    day, and doesn't stop the meeting notes for that day. A line typed on the Notes list is as before.
  - **Editing.** Press one: every part of it, Mark complete, Delete. A weekly one asks "This one" or "This and later ones"
    (`later`); done and past dates stay. Status and note are always that date's own.
  - **Undo.** After an add or a delete a bar at the foot offers Undo for 12 seconds (`did`), so Delete no longer asks first.
    `cult_task_changes` keeps what was added, changed or deleted (a room's, a facility's) and every change of a room's calendars,
    flower days, turnover days, usual days and flip date, and of a run plan's flip; what one save changed is one `batch`. History & restore on either schedule lists
    them with the saved dates, and Undo this change puts one back (`cult_task_restore`) while nothing has changed it since. An
    editor for a calendar's; for a room task someone else added, whoever added it or an editor. Checking off isn't kept there: it
    has its own Undo. SQL: `supabase/cult-task-history.sql`, applied after `cultivation.sql` and `cult-notes.sql`.
- **A room's usual days** (2026-12-23, the same ask). Runs and plans, for room setup: Transplant (days before the harvest that
  empties the room), Dry and Trim, kept in `cult_rooms.usual` ({veg 3 to 60, dry 3 to 30, trim 1 to 14}, whole each time). An
  empty box is the standard, shown in it: 21, 10, and 2 or 3 to trim (`CM.usualAuto`). Every date worked out for the room
  follows, on every page (`CM.usualOf`); recorded, moved and typed dates stay.
- **Almost everything on the page is editable** (Gianni, 2026-11-25: "This should also be editable. Almost everything will
  need to be editable"). Build each new panel with an edit path, and give an existing one that has none an Edit button
  when it is touched. Environment targets: Edit targets (each week's day / night temperature and humidity, VPD, CO2 with
  blank for none, the lights note), saved through `cult_room_set`'s `env` in the sheet's own wording ("80f - 78f",
  "62% - 60%", "n/CO2"), numbers held to sane ranges (`ENV_RANGE`).
  Task calendar (Gianni, same day: "Task calendar"): Edit calendar on Tasks changes each task's day, kind (typable, `KINDS`)
  and words, adds and removes tasks, through `cult_room_set`'s `tasks`. Each task carries the `key` its ticks are stored
  under (`CM.taskKey` takes a stored key first), kept through a new day or new words, so ticks stay; a HARVEST task's day
  also sets `harvest_day`.
  - **Recurring sprays (2026-12-15).** Retire the old spray entries from flower and veg calendars across
    facilities. Keep the other work on mixed entries and preserve its task keys. This is a calendar edit.
    Crews can still add a one-off when needed. Keep staff Notes and earlier marks intact. Overview → Tasks →
    All includes completed or skipped tasks removed from the current calendar as read-only history.
    Do not repopulate retired entries from the original sheet seed.
- **The veg schedule, on each facility's Veg page and All Veg** (Gianni, 2026-11-27, of the sheet's VEG - ALL LOCATIONS
  tab: "I think this info should be on the per facility veg room page and a page called All Veg"). Each flower room has a
  veg schedule (`cult_rooms.veg_tasks`, up to 40 `{day, kind, text, key}`, day 1 the transplant as the sheet counts; set
  through `cult_room_set`'s `veg_tasks`; seeded from the sheet's tab as of 2026-11-24 by
  `~/claude-sql/pending/cult-veg-seed.sql`: 23rd Room 1 has its own, the other 25th, 23rd and 15th rooms share one, Olympic
  has none on the sheet). `CM.vegSchedule` dates it from the transplant of the run going into the room (the plan's
  transplant day, the calendar's TRANSPLANT, else worked out from the flip (`CM.vegIn`, under Veg Schedule below), "≈" in
  the room's line and Clone cuts);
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
  **Copy for text stays after Edit zones** (Gianni, 2026-12-28, "Fix all three": Raul's first Save zones on 23rd Room 1 took
  the button away). Once the room has its own list, the button takes that list (`sendList`, `own`), marks its rows
  (`cult_zones.sent`, by `cult_zones_sent`: only rows still as they were copied, who entered them and when untouched) and says
  what went and what's new. Edit zones carries a row's day while its strain and plants are the ones sent, from the plan too.
  Only for a run with a plan, in flower or veg, never the last run's zones.
  **Plants is the row's total** (same day: the 12/21 plan for that room had 12, the plants a light, on every row: 12 on 7.5
  lights for 90). Save plan, Save zones and Copy for text ask about rows that read as plants per light (`CM.perLight`: near the
  room's usual, over lights that would hold under 0.6 of that each), each with its total. Save the totals or Save as typed;
  Copy for text offers the form or Copy as typed. "As typed" is remembered in that browser for that room, strain, plants and
  lights (`cult.asTyped`): real low rows exist, so it asks and never refuses. Both boxes say Total. The question comes on Save,
  not while typing, and is part of the form, not a browser `confirm` (which can stop the copy on an iPhone).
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
  **Edit** (Gianni, 2026-12-09, after Misty saved 15th Room C's zone 2 with its runoff amount left out: "we need to be able to
  edit stuff after it's been submitted", then "we also need to be able to see when it was edited and by who"): every logged
  line has Edit, in the day's form and in the log under it (the log's opens that day's form). The line turns back into its
  boxes, filled with what was logged, with Cancel edit; Save saves it with the day's new lines (`cult_runoff_set`), only when
  something changed. Its numbers, OR and note change; the day and zone don't (× and log it again; × stays an editor's, or
  whoever logged it within a day). Anyone who may log runoff at the room's facility may edit any line there (`cult_can_work`,
  `cult_scope_guard`). The line keeps who logged it and when and says "Edited by <name> · <when>" under it (`edited_by`,
  `edited_at`, the last edit); each edit keeps the line as it was before and after in `cult_runoff_edits` (no page reads it;
  read from Gianni's Mac). The flag trigger follows the new numbers: the same things still out of range keep their flags and
  task, which take the new numbers (a flag already emailed keeps what it said; a task started or completed keeps its words);
  anything else sets the old flags aside ('reading edited'), takes their task while nobody has started it, and flags the new
  numbers as a new reading (emailed once). An open edit holds the redraws like typed numbers; changing the form's day drops
  it. Applied from Gianni's Mac (`~/claude-sql/pending/cult-runoff-edit.sql`, the same text as `supabase/cultivation.sql`
  and `cult-runoff-range.sql`), checked with a rolled-back run as a 15th St grower and an Olympic grower
  (`cult-runoff-edit-verify.sql`, 21 of 21). **Its look** (same day: "can you make it stand out more and make it less messy"): Edit is
  an outlined button at the right of each line with × beside it, lined up line under line; the day's form says who logged
  its lines once ("Logged by Misty · Wed 12/9, 3:41 PM") when one person logged them together (within 10 minutes), else each
  line says who and when; a line's Note column holds only its note and who edited it last. On phones Edit sits at each card's
  top right, and the log's Edit column stays in view while its numbers scroll sideways. **Its day and zone too** (same day:
  "Can you make sure other stuff that is input manually by the employees can also be edited?"): an edit's Day and Zone (typable,
  the room's zones) move a line logged under the wrong one; its out-of-range task (done or not) and flags go with it, and an
  email already sent isn't sent again (`cult_runoff_set` takes `day` and `zone`, `cult_runoff_flag_tg`; `~/claude-sql/pending/
  cult-edit-gaps.sql`, verified by `cult-edit-gaps-verify.sql`, 33 of 33). That sweep found everything else the crew types
  already editable (task ticks, notes, dates and one-offs, checklists, crew answers, alert answers, photo tags, Notes lines
  and the meeting) except a photo's Urgent and the Notes crew list, changed the same day (below).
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
  row shows its site's veg room in the Air and Root zone cells (else "No veg sensors connected"; blank while the places aren't read),
  each dry room is a row of its own under the Veg row, and a press opens
  the same graph (`ovxCells`, which the flower rooms' cells and the Veg page's use too). Each Veg page has a
  Sensors now panel under its title (`vegGlHTML`: the Overview's banded table, drawn again with each read, `vegGlPaint`). "Olympic room 4" stays unmatched
  until it is a flower room in the app. A place's readings can also be AROYA's alone (25th Veg, below).
- **AROYA and Grodan probes in the same tiles** (Gianni, 2026-12-03: "we also need connect arroya for filifera/olympic",
  "grodan is for imperial"; "yes" to the design and to renaming the Overview's "Growlink now" to **Sensors now**, its Air and Root zone groups since 2026-12-09). A room's
  AROYA or Grodan row (`cult_substrate_now`) joins its Growlink row (`CM.subMerge`): its probes take the place of Growlink's
  substrate sensors in the VWC, Substrate EC and Substrate temp tiles, the Overview's columns, the 24-hour, 3-day and 7-day
  graphs (each system's log read apart, `subSpanLoad`; the graph's key names the system) and Alerts; a room Growlink doesn't
  read (Olympic Rooms 1-2, 15th St) gets a row of its probes alone. A probe at exactly 0 is dead there too (`GL.DEAD0`).
  Probes are listed zone first. The head says "AROYA · read 4:53 PM" beside Growlink's line; Needs attention names the
  system that stopped (its readings, its job on Gianni's Mac, or this page's read; `sub:` keys). Substrate readings are
  shown, never judged against a plan.
  **AROYA** (live 2026-12-04 for Olympic Rooms 1-3, 2026-12-08 for 25th Rooms 1-3): AROYA's Public API, GET only, key
  `AROYA_API_KEY` in `~/ar-automation/.env` (from AROYA support, saved from the email unseen; it reads the "Wizard Trees
  Olympic", "Filifera LLC DBA Wizard Trees" and, since 2026-12-08, "Filifera LLC DBA Sinsemilla" facilities; AROYA gives the API as-is, no support). A room's chart (`/public_api/rooms/<id>/chart/`,
  ISO start and end, two days at most a call) gives each zone's soil_moist (VWC), pore_ec (pore EC, what AROYA's screens
  show) and soil_temp every 3 minutes; the job reads the last 30 minutes each run and sends each zone as a row (`per:
  'zone'`, so the page says "AROYA zones"), and on its first runs fills each room's last 7 days as 5-minute averages.
  Olympic's AROYA rooms carry 5 zones as the app's carry 5 tables. **Olympic Rooms 1-2 take their climate from AROYA too**
  (Gianni, 2026-12-04: "yes"; they have no Growlink): air temperature, humidity, VPD and CO2 from AROYA's room series
  (`CLIMATE_ROOMS` in the job; `cult_substrate_log` has temp, hum, vpd and co2 for them), in the same tiles, graphs and
  Overview columns. The page adds a system's climate only for a kind Growlink doesn't read in the room (`GL.CLIMATE`,
  `subMerge`, `subLog`); with no light hours typed for those rooms, their climate is shown, not judged. **25th St's probes are AROYA's "Filifera LLC DBA Sinsemilla"** (Gianni,
  2026-12-08: "pretty sure our api has access to filifera now, can we set that up?"; "Filifera LLC DBA Wizard Trees", Rooms
  1-5, has no readings): Flower 1 and 3 are 25th Rooms 1 and 3 (AROYA's air temperature against Growlink's over 24 hours,
  r 0.97 and 1.00, the same lights-on hours), and Flower 2, which has no air sensor, is Room 2, as Metrc names them. Their
  probes fill the substrate tiles (25th has no Growlink substrate probes); their climate stays Growlink's (not in
  `CLIMATE_ROOMS`). **25th St's veg room is Sinsemilla's Veg 1** (Gianni, 2026-12-09: "Yes, add 25th Veg", after asking "no veg
  sensors for filifera?"): a place with no Growlink room (`cult_places` F-veg, `growlink` null), its VWC, substrate EC and
  substrate temp on the Overview's 25th Veg row and the Veg page's Sensors now panel, drawn as the other places are (the
  page reads `cult_substrate_now` and `_log` for the places' ids too). `cult_substrate_now` and `_log` lost their foreign
  key to `cult_rooms` for the same trigger the Growlink tables use (`cult_gl_target_check`: a room or a place; `cult_sub_gone`
  takes a removed room's or place's rows), their select rules take `cult_my_places()` too, and `cult_substrate_save` files
  a place's id (applied from Gianni's Mac). Veg 2-3 send nothing, so they stay unmatched; Gianni hasn't said they'd be
  separate rooms.
  **Grodan** (15th St): the GroSens API comes with Imperial's subscription at no cost (Nicholas Ray Flores, Grodan, 2026-12-03),
  but works only on Grodan's bridgeless setup: Imperial still has the old bridge (the new LTE gateway was shipped to Raul in
  September), and Akram Krayem is updating the agreement for the data sharing. Migrated to bridgeless 2026-12-08, agreement
  signed, API on 2026-12-09 (Nicholas's email that day: base https://grosens-api.egro.grodan.com, docs /swagger-ui; e-Gro
  moved to https://grosens.iq.grodan.com; 1,000 requests a day, 100 sensors a request, burst 2, 5 a second; only each
  probe's last reading, no history; only bridgeless probes mapped to a room or section). Gianni's own e-Gro login is the
  facility's one API user (his answer 12/9: "1 mine, 2 yes, 3 yes": his login, every 5 minutes, built in the substrate
  session). **The job never holds the e-Gro password** (Claude may not authenticate with a password, and a script it writes
  counts the same): Gianni takes the first refresh token himself (the Swagger page, Access token acquisition, POST
  /data-api/v1/access-token with his username and password, Try it out, then copy `refreshToken`), Claude saves it from the
  clipboard unseen (`node cult-grosens-sync.mjs --token`) into `data/cult/grosens-token.json` (mode 600), and the job takes
  each new access token from the refresh token, saving the next refresh token first. If GroSens ever refuses the refresh
  token, the meta note says so and Gianni takes a new one the same way. Job: `~/ar-automation/cult-grosens-sync.mjs`
  (`lib/grosens.mjs` allow-list: the token call with a refresh token only, GET facilities, sensors, sensor-mappings,
  rootzone-data; never rootzone-data-averages, which counts dead probes), tests `test-cult-grosens.mjs`, launchd
  `com.wizardtrees.cult-grosens` every 5 minutes (about 300 requests a day; it stops itself at 900). Each probe is a row
  (Probe 1, 2 ... per room, its section as the zone when a room has several; no serial numbers sent): VWC = waterContent x
  100, EC in mS/cm, temperature °C to °F; dead (0) and out of the media (under 2%) as AROYA's. Sections are filed under
  15th Rooms A, B and the 6 Lighter by facility and section name (`SECTION_MAP`), shown to Gianni before the first save:
  Imperial Room A to IA, Imperial Room B to IB, Breeding Room to IC (Gianni, 2026-12-09: "1 yes"), and Veg to 15th St's veg
  place `I-veg` (`cult_places`, no Growlink room; "2 yes": shown on the Overview and the 15th Veg page like 23rd's and
  Olympic's). Live since 2026-12-09 7:26 PM (launchd `com.wizardtrees.cult-grosens`): 15th Rooms A (7 probes), B (6), the 6 Lighter (4) and 15th Veg (4).
  Their probe graphs start then (Gianni, same evening: "is past data not avaialbe?"): the API gives no history and 15th St
  has no Growlink, so nothing before the first run can be read in.
  **The air, from GroSens IQ** (Gianni, 2026-12-11: "grodan's api doesn't offer everything we need. We'll need to create a
  scraper"): the API carries root-zone readings only, but GroSens IQ, Grodan's web app, also shows the air (temperature,
  humidity, VPD, CO2) of each room with a climate sensor: Veg, Breeding Room (the 6 Lighter) and Dry Room imperial; Rooms
  A and B have none, and a room is read as soon as GroSens IQ shows it reading the air. `~/ar-automation/cult-grosens-iq-sync.mjs`
  (tests `test-cult-grosens-iq.mjs`, launchd `com.wizardtrees.cult-grosens-iq` every 5 minutes, about 15 seconds a run)
  opens GroSens IQ in a hidden browser on its own profile (`data/cult/grosens-iq-profile`), which Gianni signs into
  himself in the window `login-grosens-iq.mjs` opens (Claude opens it when he asks): the job never sees, types or keeps a
  password, and when the sign-in runs out the Grodan job's note says "GroSens IQ needs Gianni to sign in again". Read
  only: it opens My grow-op (which rooms read the air) and Conditions, picks each air room in the page's room list, and
  keeps the 3-minute readings the page itself asks Grodan for, narrowed to what it hasn't kept; the page's 100-day hourly
  request goes through only for a room's first read (34 days of it, so the air graphs reach back to 2026-11-07) and is
  stopped after that. Every reading goes to `cult_substrate_log` (source grodan, half a second after GroSens IQ's own
  time, so it never lands on a probe row or overwrites one); the newest of each kind goes to `data/cult/grosens-iq-air.json`,
  which the Grodan job puts on the room's live row (`mergeAir`, per room as AROYA's climate), so one job writes a room's
  live row. °C to °F, Pa to kPa, and the light sensor as lux (below). Dry Room imperial is 15th St's dry room
  place `I-dry1` ('Dry room' in `cult_places`), listed on the Overview under 15th St like Olympic's dry rooms. Live since
  2026-12-11 7:40 AM.
  **15th St's lights, from GroSens IQ's schedules** (Gianni, same day: "grodan shows if lights are on/off right? Can we
  include that?"). GroSens IQ judges day and night by each room's light schedule (its photoperiods), as Growlink's
  `lights` does elsewhere, so the scraper keeps the schedule in force on the grows' day for each app room (`lightsOf`: on
  and off as HH:MM, the operation's time zone) in the same file (`lights`, with when it was read). The Grodan job puts it
  on the room's row while read within a day (`cult_substrate_now.lights`, stored by `cult_substrate_save` only as
  `{on, off, tz}`), and `subMerge` takes it where Growlink has no schedule: the Lights column says on or off with the next
  switch, and the room's readings are held to the plan's day or night numbers as everywhere else. Dry rooms get none
  (GroSens IQ's stage DRY: kept dark; the 12 hours it lists for 15th St's is its default), as Olympic's Growlink dry rooms.
  On 2026-12-11: Room A on 1 AM to 1 PM; Room B and the 6 Lighter on 1 PM to 1 AM; Veg on 2 PM to 8 AM.
  **15th St's light sensor, from GroSens IQ** (Gianni, same day: "Yes, add it", to adding it to the Light column so lights
  stuck on get flagged). Veg, the 6 Lighter and the dry room have one (Rooms A and B have none). GroSens IQ labels it W/m²,
  but its numbers are on the lux scale of Growlink's light sensors (about 17,000-26,000 with the lights on, under 10 off),
  so the scraper keeps it as `light` in lux (`AIR`, `toUnit`), on the live row and in `cult_substrate_log.light` (stored by
  `cult_substrate_log_save`; the first run after the change refilled the 34 days). `GL.CLIMATE` lists `light`, so
  `subMerge` takes it where Growlink reads no light. The light level is held to the schedule (`glLightOdd`: under 1,000 lux
  with the lights on, over 500 off, 30 minutes after a switch) in flower and now in veg too, which needs no plan; dry rooms
  aren't held to it. An Overview cell at odds says "should be off" or "should be on", and a flower room's alert names
  Grodan's schedule. Veg places aren't in Needs attention (no place is). Veg read lit around the clock from 12/8, through
  its 8 AM to 2 PM dark period.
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
  it again. Urgent photos carry an Urgent badge on the grid and in the viewer. **Urgent changes in Edit tags** (2026-12-09):
  ticked later, the admins are emailed it then, once (never twice for a photo); unticked, only its badge goes. Every change
  to a photo (tags, Urgent, removed, put back) is kept before and after in `cult_photo_edits` (read from Gianni's Mac).
- **The Overview in the Olympic tracker's look** (Gianni, 2026-12-09, with a picture of the Olympic Product Tracker: "I kind
  of like the UI look of this, could we do something similar for the overview. Show me a mockup first", then "Yes, build it"
  to the mockup and "what about this section?" of the Tasks). Rooms is a block per facility (`ovRoomsHTML` in `#ov-gl`, no
  panel): a line with its name, its company, a pill (rooms, how many flower, the next harvest), up to two pills for what is
  due today or overdue (then "+N more"), one for readings off plan, and a chevron; a press or Enter on the line folds the
  facility, kept on the device (`cult.ovShut`). Its table had four column groups, each in its colour: Next dates (green: day
  of flower, clone cut, harvest, trim; the cyan timeline above since the same day, below), Air (blue: temp, humidity, VPD, CO2, light), Root zone (amber: VWC, substrate EC,
  substrate temp, `OVX_ROOT`) and Lights (purple: on in green or off in red with when they switch, and the read time); a
  reading's column shows only when some room shown has it. Each room's name is green (a button to its page, plain for a room
  switched off) with a pill under it: in flower its week, plants and strains (blue; amber within 3 days of harvest), after a
  harvest its run's state and the next flip (green), else when it flips or Empty (grey). A date reads done (green, with a
  check), overdue or today (red), tomorrow (amber), else how far off ("in 20 days", "18 days ago"). Then the Veg row (its
  pill is `vegSum`) and the dry rooms. **No Facility row** (Gianni, same day: "i don't think this bottom row is necessary"):
  the foot row it had at first (how many rooms flower and their plants, the next clone cut, harvest and trim, each
  reading's range over the rooms in flower, lights on and off) is gone; the facility's line still counts the rooms in flower
  and names the next harvest.
  Readings off plan are red here (and on the room page's tiles since the restyle below); a press still opens the reading's graph (`ovxCells`,
  `ovChartHTML`). In the light look text takes each colour's darker ink (`--gx-*-t`, 4.5:1 or better on the page, the panels
  and the group heads; the check measures it); the dark look uses the bright colours. **Tasks, the Veg Only tables and Next
  trims match**: a plain title bar, a green-banded header row, rows split by lines and banded
  by date, dates in colour with no fills, room names as green links (the Undo buttons keep theirs), DAILY in blue; Next
  trims cards have a green top band and fit their content. Scoped to `#view-rooms` at first; the base rules since the restyle below.
- **The Read column fits and opens a card** (Gianni, 2026-12-11, of 25th St Room 2's cut-off "Thu 12/10 1:2…": "this read
  cuttoff makes it unreadable, let us click for more info"). The Read cell of the Overview's and the Veg tables shows the
  time, with the day under it when it isn't today. A press opens a card about that room only (`ovReadHTML`): each system
  reading it (Growlink, AROYA or Grodan) with its newest reading and how long ago, each reading's newest time and how many of
  its probes or sensors read, then, while that system still reads, each probe or sensor that doesn't (stopped at a time, out
  of the media, or reading 0), and a job that stopped, with its note.
- **Every page in the tracker's look** (Gianni, 2026-12-09: "Yes, restyle them", to the room pages, Veg, Alerts and Trim
  Yields still in the sheet's lavender). The Overview's table rules are the base rules of `.ovt`, `.ovk` and the cards (no
  `#view-rooms` scope, no `--ov-*` left), and every `table.t` header has the green band. A room's page: each reading's tile
  in its group's colour (Air blue, Root zone amber: a top line, a tint and the label in the group's ink, `gx2`/`gx3`), off
  plan red (value, words and line; the Environment targets' off-plan cells too), labels at the top of every tile; tasks:
  today's rows a blue tint with a bar, late and today's days red, the kind a coloured word (Action red, Spray blue, others
  grey). Veg: Sensors now in the Overview's banded table (`.ovx.ovx-v`: Air, Root zone, Lights; a reading opens its graph),
  the veg schedule's room rows a grey band with the room in green. Alerts: the same tables, a facility, room and day at the
  top of their rows. Trim Yields: two banded groups (Trims green; To come purple, its cells tinted), each facility plain
  and top-aligned, rooms as green links.
- **A trim on the sheets is done on the Overview** (Gianni, 2026-12-09: "why is 23rd showing overdue trim I can see it in
  the google drive and the distro pipeline app?"). 23rd Room 1's trim was on the sheets (SLANE's Dec 1-2 tab, 107.8 lb) and
  its run read Trimmed, but nobody marked its calendar TRIM (12/1), so its date cell and its facility's pill said overdue.
  The Overview's trim (`ovTrim`: the date cells, now the timeline's trim, the facility pills, Next trims) now follows the trim sheets once the run is
  on them: the sheets' first day, done after their last (as the harvest follows Metrc); else the calendar's TRIM, else the
  run's worked-out trim. The calendar task itself is unchanged in the task lists. The Overview reads each harvested room's
  history itself (`loadHistory` from `renderRooms`, an hour's cache; each answer draws it again, `ovSoon`), so this holds on
  a fresh visit too (Gianni, same day: "it's still marked overdue?": until then only a room's page read the history, so the
  Overview showed the sheets' trim only after that room's page had been opened).
- **Next dates as a timeline** (Gianni, 2026-12-09: "I kind of want to take this next date section and turn into into a
  horizontally scrollable (but not with runs separated vertically) just each facility get's a row for it's runs", then, of
  the mockups, "A is the closest", "cyan but remember this is being pushed into a timeline up above the room api monitor
  section", "it should be collapsable as well" and "A's form with cyan color scheme"). The four Next dates columns left the
  facility tables (they keep Air, Root zone and Lights; their minimum width went from 1240px to 900px) and became one panel
  above them (`ovTlHTML` in `#ov-tl`, drawn before `#ov-gl`; not in Veg Only; it follows the site filter). Its line (a cyan
  dot, Next dates, the chevron) folds it on a press or Enter, kept on the device (`cult.ovTl`, open at first; folded at
  first since the same evening, below). At the left,
  in view while it scrolls sideways: each facility's name and company once beside its rooms, each room's name (green, a
  button to its page as in the tables) and its state (its week in flower, amber within 3 days of harvest; its run's state
  after a harvest; when it flips; Empty). A lane a room from the Monday of last week, 12 weeks at 20px a day, under a cyan
  band: the months (the name kept in view), each day's weekday and date, today boxed with a line down the lanes, weekends
  shaded, a line each Monday, facilities split by lines. In a lane (`CM.ovLane`, by the rules the date columns had): the run
  in flower a cyan bar from its flip through its harvest day, its run and day of flower at the left and the harvest at the
  right; overdue, the harvest red and a red stretch through today; a harvested run grey through its harvest with a check
  (its words after it when it is too short); a run to come dashed from its flip, with its planned harvest; a dry line from
  the day after the harvest to the trim (`ovTrim`; done faint with a check, overdue red); the next run's clone cut a hollow
  diamond (done faint, overdue red). Each bar and mark shows the longest words that fit and all of them in its tooltip; the
  marks' words never overlap. It keeps its place through the 5-minute redraws. Its colours are cyan (`--gx-tl`, `--gx-tl-t`:
  #0891b2 and #155e75 in the light look, #22d3ee in the dark), held to 4.5:1 like the others. No legend (no explanatory
  notes on pages).
  **A colour a stage** (Gianni, same day: "can we try having more colors to distinguish flower, clone cut, harvest, drying,
  trim, ect"): flower stays cyan (dashed to come, grey once harvested, red past its day); the harvest is pink (`--gx-hv`,
  `--gx-hv-t`: #db2777 and #9d174d light, #f472b6 dark; its words on the bar and a pink end on the bar's harvest day); the
  dry line amber (`--gx-root`); the trim a purple dot and words (`--gx-lit`); the clone cut a green diamond and words
  (`--gx-cyc`); done faint, overdue red. **Everything opens a card** (Gianni, same day: "everything should be clickable to
  get more info"), about only what was pressed (`otOpen`, its values in their stage's colour, and Open for a room switched
  on): a flower bar (its flip, day, harvest, Metrc's plants, the room's strains), its harvest words, pink end or red days
  (the harvest day, how far off or overdue, Metrc's plants, the cycle), a harvested bar (its harvest days, flip, plants,
  pounds on the trim sheets, the run's state), a run to come (flip and how it was set, clone cut, transplant, harvest, the
  plan's strains), a dry line (from, to, days against the room's usual), a trim (its days, done or overdue, where the day
  came from: the trim sheets, the calendar's TRIM or worked out, pounds from the sheets), a clone cut (cut by, its status,
  where the day came from, the run's flip and planned strains), a day in the header (every room's dates that day) and a
  facility's name (its rooms, what is overdue, the next harvest, trim, clone cut and flip). Each bar, dry line and mark
  knows its run (`ri` in `CM.ovLane`); `ovTrim` says where its day came from (`src`). **Folded at first** (Gianni, same
  day: "let's make collapsed the default for the next dates section but make the expandableness more obvious"): it opens
  only on a device where it was opened (`cult.ovTlOpen`; the old `cult.ovTl` is no longer read), and its line is a
  cyan-tinted panel with a cyan Show button (Hide while open).
  **The stages stand out; the cards look like Next trims** (Gianni, 2026-12-10: "I want the on click trim popup to look
  more like these. Trim, drying, clone cuts need to stand out more"). Under the flower each lane has a track of its own
  (lanes 54px): each dry an amber bar with its days in it (dried N days, drying · day k of n, drying N days), each trim a
  purple block over its days (the sheets' first to last day; to come, the calendar's or worked-out days), each clone cut a
  12px green diamond; a trim's and a cut's words in a pill of its colour beside it (right, else left, never over
  another's); done paler, overdue red. The cards (`otCard`, `#pop.otp`) take the Next trims cards' look: a bar in the
  stage's colour with the room's name in green (a press opens the room; the separate Open button is gone) and what it is
  (Trim · Run 7), the day in bold in the stage's colour with when at the right, a row a strain (its swatch, its name, its
  plants and lights in flower, plants and pounds once trimmed, plants and wet pounds once harvested; the rows come from
  `ovNowRows` and `ovPlantsWords`, shared with Next trims), a total, then small rows. A trim to come shows Trim Yields'
  expected pounds (`CM.roomTrims`; when they are held to the room's last trim or average, what the strains add to), the
  last trim and the usual days; a past trim its bigs, smalls, pounds per light and the change from the last. A run just
  harvested whose harvests have not reached the history yet lists the strains Metrc moved into flower for it (`V.P.went`).
  **More history** (Gianni, same day: "there should be more historical data as well", taken as both the timeline's past
  and each card's numbers): the timeline starts on the Monday before the earliest clone cut or flip of a run on record
  (Metrc's harvests and clones, the trim sheets), at most 52 weeks back (`otFirst`), and still opens on the Monday of last
  week; it keeps its place by its days through redraws while its first day moves back (`otKeep`, `otPlace`, `data-w0`).
  While it is open every room's history is read for it (`otHist`, cached an hour). Every run's clone cut shows (Metrc's
  day the clones were entered for the runs in the room and before; the next run's from the calendar or the plan), and
  each past run's drying and trim.
  **A Today button** (Gianni, same day: "a today button right here to center things", pointing at the empty corner
  above Room): the corner over the room names holds a cyan Today button (the Show button's look) that scrolls the lanes so
  today sits in the middle of what is in view (`otToday`; smoothly, unless the device asks for less motion). The timeline
  still opens on the Monday of last week.
- **Each room's lights beside its name** (Gianni, 2026-12-11: "Can we show the number of lights to the right of each room
  button?"), on the Overview's room cells and the timeline's (`roomLtHTML`, `CM.roomLights`): the last trim sheet's count for
  the room (not a copied tab; Gianni, same day, of 23rd Room 2's 60 on the diagram and 54 on the sheets: "Use the trim
  sheets"), else the room's tables' lights (the diagram's fixtures, else typed under Arrange zones) when every table has them,
  else the lights its zones give this run. Nothing shows until the room's history is read, so a count never changes under the
  reader; a room the person can't open, or whose read failed, goes by its tables and zones. The Overview reads every room's
  history for it (about 206K for all 12 rooms, cached an hour). A hover says where the count comes from, and the diagram's (or
  Arrange zones') count when it differs. The room maps still draw the diagram's fixtures. A room's name under its facility
  drops the facility's first word, so "15th 6 Lighter" reads 6 Lighter and fits the timeline's column with its lights.
- **Strains and Pheno hunts** (Gianni, 2026-12-10, of Scotti's "Can we have a area for strain catalog and pheno hunts
  that are actively going on": "add a page called strains (it should show all strains currently growing whether that's in
  flower or veg). But we also need to do something to track pheno hunts [sub page on strain page]").
  Since 2026-12-15, the top **Strains** button and `#strains` open **Pheno hunts → All hunts** by default.
  The **Strains** subtab opens the catalog (`#strains&catalog`). A room's own `#room=..&strains` link still opens
  that room's Strains panel. The catalog lists every strain
  growing now at the reader's facilities from Metrc (`CM.strainsNow`): flowering plants in a room's Metrc location are in
  flower there, in a location named for moms they are moms (as on the Veg pages), and `cult_metrc_veg` is veg. One row a
  catalog strain (matched by Metrc code, else by its name or other names), else a hunt (a cross whose Metrc name a hunt
  lists: every spelling in one row under the hunt's name), else a Metrc name ("Not in the catalog", or "Hunt not written
  down" for a cross). Columns: status, flower, veg and moms (sortable), and where (each facility's rooms, then Veg and
  Moms). A typable Facility filter (kept on the device, `cult.genSite`) and Find (name, code, cross, other names, Metrc
  names); below, folded, the catalog's strains not growing now and the removed ones with Put back. A strain's card: code,
  status, cross, finish, other names, its Metrc spellings, the hunt and pheno it came from, and where it grows (in flower
  since, planted). Room setup people add and edit strains (typable status), remove them (Undo, Put back), add a name Metrc
  has to the catalog, or say it is a strain on the list ("Same as": Metrc's name becomes one of its other names, a Metrc
  code nobody has becomes its code). **Pheno hunts** (`#strains&hunts`): the active hunts (facility, popped, seeds, phenos
  by stage, what Metrc has under its names now), then "In Metrc, not written down" (crosses growing that no hunt goes by,
  each with Write it down: a hunt with its name, facility and Metrc name filled in), then Done and Removed, folded. **A
  hunt** (`#strains&hunt=<id>`): Edit (cross, facility, seeds popped, sprouted, popped, active or done, Metrc names, notes), Mark done,
  Remove (Undo); its phenos (laid out as in **Pheno hunts traced**, below), the strain a keeper became (Link a
  strain, or add it to the catalog as "<hunt> #<n>", testing, linked at once), remove (Undo); Add
  phenos #from to #to (up to 300 at a time, only the missing numbers); and what Metrc has under its names (now by place,
  harvested and destroyed). Check-off people at the hunt's facility record hunts and phenos; only room setup people change
  the catalog; Grower view only looks. On phones each strain, hunt and pheno is a card. A pheno hunt, as the sheet ran
  them: pop a cross's seeds, number each seedling, rerun the promising ones from clones, fast-track the best (moms kept),
  give the keepers a Metrc code and a name in the catalog, kill the rest. **Nick and Liz run the hunts** (Gianni, 2026-12-10:
  "This pheno hunt thing will primarily be a Nick/Liz thing since they're incharge of veg and this stuff"): both may
  record hunts and phenos and change the catalog at all four facilities.
- **Pheno hunts traced step by step** (Gianni, 2026-12-10: "link every seed to mother, every clone to a seed (and specific
  plant in veg->flower->harvest->trim->testing?). Can we make the current pheno hunt page more clear about the order of
  operation and tracing keeper, reruns, and kills back to the mother plant and clone cut ect?", then "Yes, build it" to the
  mockup; every cross is made here): a hunt's name is "Mom x Dad" (`CM.crossParts`: the last x splits; S1, or a strain
  crossed with itself, is selfed) and a hunt runs 11 steps: Cross, Seeds, Pop, Number, Clone, Flower, Harvest, Trim, Test,
  Call, Keeper; reruns and fast tracks go round again from Flower. `CM.huntTrace` reads what Metrc has under the hunt's
  names: its runs (one location's plants that went into flower within a week, each with the harvests there after it),
  numbered from the seedling run (when calls are made and Metrc's first run is still in flower, the seedling run was before
  Metrc's window and that one is run 2), its moms (a moms location, not a room) and its clones in veg. Each step is done
  (from Metrc or what was written down), now (where the hunt is), missed (gone past with nothing to show) or to do. The
  **list** groups the active hunts by the step they are on (Pop; Number and clone; Flower: the seedling run, a rerun or
  fast track waiting for a room, or one in flower; Trim, test and call; all killed; a keeper not named; named), each with
  11 dots, the run it is on and a Now line of facts. Each cross opens (its arrow) to a table of its runs, the seedling run
  then each rerun or fast track, worked out as its page does (`CM.huntRows`, each run's `fact`), in plain words: Room, Into
  flower (day and plants), Harvested (or In flower and its days), Trimmed flower (the trim sheet's grams, its line in the
  note), THC (the lab's flower result; a vape or pre-roll made under its name only as a note) and Calls (by number, a
  keeper with its name). Nothing found is a dash whose hover says why; a run waiting for a room is one line ("Waiting for
  a room · 3 moms in Veg Mom"); what the hunt waits on is amber. Open every run opens them all. Gianni, 2026-12-11: "we
  should probably have separate lines or dropdowns per cross, so we can better track each run", then of the first version
  (steps 6 to 10 with dots): "the drop down isn't very intuitively readable". Which crosses are open is kept in that browser. Opening one reads what its page reads: the trim sheets of its runs' rooms, the lab's results and, only when a
  pheno has a tag typed, that hunt's Metrc trace (up to 600 plants, so never for every cross at once). **A hunt's page**: Family tree (Mom and Dad (pollen) from the catalog,
  Seeds crossed here, each numbered pheno as a chip by its call, the seedlings with no number, the strain each keeper
  became), Order of operations (the 11 steps), Each pheno, start to finish (its seedling's tag, the day its clones were cut
  and where its mom lives, each run: where, into flower, harvest, dry grams, THC, terpenes and the test in words, its call
  and the day of it, where it is now; run 1 shows the cross's seedling run from Metrc until one is written down; Number
  them fills Add phenos from #1 to the seedling run's count), In Metrc (now, its runs, moms, harvested and destroyed) and
  History (every change to the hunt, its phenos and their runs; Restore on any older version, asking first; a removal
  comes back with Put back). A pheno's card: its call (a new call is dated today unless a day is typed; back to Growing
  clears it; the Call pill opens the smoke test, below), its tag, clones cut on, mom kept in (typable: the facility's Metrc
  locations, moms first), notes, the strain it became and its runs. A run's card: run, where (typable: the facility's
  rooms and Metrc flower locations), plants, into flower, harvested, dry flower in grams, THC %, terpenes %, the test in
  words; a new run starts from the cross's run of that number in Metrc (one plant for the seedling run). The app's copy of
  Metrc keeps counts by strain, location and day, so each pheno's own facts are written down by Nick and Liz.
- **Each pheno filled in from Metrc** (Gianni, 2026-12-10: "For the pheno hunt, let's try to device a simple workflow for
  nick and liz, see how much can be automated by pulling from METRC and how much will need to be entered by hand by
  liz/nick", then "Yes, build it"): Nick and Liz type two things a pheno needs, its seedling's tag and its mom's tag (on
  its card: typable, the last digits pick the one plant on the list that ends in them, flower plants under the hunt's
  names for the seedling, plants in a mom location for the mom; a whole tag is taken too; anything else is refused and
  the old tag kept), plus its call, dry weight and test. From the tags `CM.phenoMetrc` fills in the rest in Metrc's grey
  wherever nothing is written down: planted day; its mom, where she is and when she was destroyed; its clone batches and
  the first cut day; run 1 (its own plant: room, into flower, harvest day, wet grams); each later run (its clones' plants
  by room and week: plants, harvest, wet grams, destroyed with the note), each with "Write down run n" that opens a run
  card filled from it; and, when a run all went into one finished harvest, about how much of that harvest's packaged
  weight its wet weight makes ("≈ 250 g packaged, est.", the hover says how; packaged is flower and trim, not dry
  flower). What is written down always wins. **The crew's Metrc source tags are often another plant's** (25th's Dark
  Matter x Zangbanger mom …017278 is the source of record for Riptide, Bluebanger, Pool Party and six more batches), so a
  batch counts only when its strain fits the pheno: one of the hunt's names, or the catalog strain the pheno became or
  whose cross is "<hunt> #<num>" (Metrc's name for it or the start of it: "King Tide" for King Tide 23), and nothing below
  a batch that doesn't fit counts; the others show as "+n batches of other strains". A keeper's runs after its call are
  production and stay off its rows. The hunt's Order of operations counts these too (clones cut, flowered, harvested, a
  rerun in flower). When a hunt's Metrc data is over 7 hours old, the hunt page says when it was last read.
- **A row per run, its trim from the trim sheets, its test from the lab** (Gianni, 2026-12-10: "in the case of a rerun,
  shouldn't there be like a second row starting at 6 flower since it will come from a diff harvest and diff trim ect?" and
  "why is trim and test blank, isn't this the brainfreeze trim? Can you not see the test results in my emails?", then
  "Yes, build 1-3"): Order of operations keeps steps 1 to 5 once, then a row per run from Flower to Call (`CM.huntRows`):
  run 1 the seedling run, then each rerun or fast track ("↺ Run 2 #2, #9 rerun"), the run waiting for a room starting at
  Flower; each row ends in the keepers called on that run, so a keeper sits on the run it came from and a rerun still
  waiting says "No keeper yet" (Gianni, 2026-12-11, of one Keeper card drawn down beside every row: "not sure brainfreeze
  should extend vertically like this"; on a phone the rows stack). A call goes to the run harvested last
  before its day; an undated call (from the sheet) to the first. A run gone past with nothing recorded says Flowered,
  Harvested, Trimmed or Tested with what is missing. **Trim** (`CM.runTrim`) comes from the trim sheets of the room and
  harvest day the run was harvested in (read as the room pages read them): lines that name the cross, a pheno ("#9") or the
  strain a keeper became are the run's; one line alone is the whole run under one name (Brain Freeze, Nov 6-7: the 11
  seedlings of Smoothie x ZB, 1,347 g; on 25th's September 3-5 tab RIPTIDE, GRAVITIDE, KINGTIDE and POOL PARTY are each
  one cross's whole seedling run, about 14 to 17% of its wet weight like Brain Freeze); lines by number are each that
  pheno's. With none, the room's Phenos line: the run's share by its harvest's wet weight in Metrc among the crosses no
  line names and the plants under Metrc's pheno placeholder strain, Cream ("≈ 514 g, the run's share, est.": Blue Magic x
  Zoap's of 15th Room B's 3,032 g on Nov 27-28, six crosses of 6 plants each), all of it when it was the only one. A run
  still drying or waiting for its trim says so and is not missed. **Test** (`CM.runLabs`): a flower COA whose batch is the
  run's facility, room and harvest day (2 days either way) and whose strain is one of those names; one the lab named by
  number is that pheno's. A product made under one of those names (a vape, pre-rolls) within 60 days after the harvest,
  before the next run's harvest and never after a keeper's dated call (that is production) is shown with its type first
  ("Vape · THC 77.1%"), never as the flower's test: Brain Freeze's only result is its vape, so its Test step reads "No
  flower test". In Each pheno, start to finish, Trim and Test fill in from these in Metrc's grey (its source in the hover)
  until one is written down: a pheno's own line or result, else the whole run's labelled "whole run"; a product only on the
  keeper whose name it carries. **The seed count is never asked for** (Gianni, 2026-12-10: "not sure the count for #2
  really matters since if they don't pop/flower they aren't going anywhere ... what we're really tracing back to is the
  clone cuts right?"): Seeds is done once the hunt is written down; the trace runs mom, clone cuts, runs.
- **Each step card shows its day** (Gianni, 2026-12-11, of Tidebanger x Bluebanger's cards: "dates on these would be real
  nice"), top right, and the card's words leave that day out: Pop the popped day written down, else the cross's first batch
  in Metrc (`cult_metrc_batches.planted`, read with the hunts: its seeds, since every clone batch is cut after them; "seed
  batch in Metrc"), never a day Metrc only shows the plants by (that stays "in Metrc by 11/2" under it, no corner day);
  Clone the clones-cut days written down, else its first clone batch in veg or its first mom in Metrc; Flower and Harvest
  the run's days; Trim the trim sheet tab's days (11/6-7); Test the lab result's day; Call the days the calls were made;
  Keeper its call's day. A step with nothing to show has no day. On a narrow screen the day drops under the step's name.
- **The smoke test is the call** (Gianni, 2026-12-11, of Carlos's pheno log: "carlos sent me this, we should save the
  data, this is what the call section will look like"; Victoria: "Testing=smoking all of them. Different from lab
  testing"): the Call pill opens the smoke test editor. The score beside it opens the scorecard for that run.
  The editor defaults to the last run harvested and records
  its weight (the run's dry flower), nose, grind, taste, smoothness and uniqueness each 1 to 5 in half points, the total
  out of 25, notes on its look, its terpenes and its traits, a star, and the call. All five scores or none (the database
  refuses four of five and a quarter point); "Save and score #N" goes on to the next number. The scores live on the run
  (`cult_pheno_runs`: nose, grind, taste, smooth, uniq, look, terp_notes, traits, starred, scored_by, scored_at; who
  scored it and when are set by the save when a score changes and kept otherwise), so History shows each change and puts
  it back. The Call column shows each run's total and star; a run's Test step reads Smoked, "2 of 3 scored · best #1
  21.5", dated the LA day it was scored (a THC written down or a lab result still leads, the smoke test beside it); the
  hunts list's Calls column shows how many were smoked and the best. Carlos's own page (a claude.ai artifact) keeps its
  own copy: nothing comes over from it.
- **Germination, and which runs are reruns** (Nick and Liz, 2026-12-10, in a chat Gianni sent: "if we pop 30 seeds and only
  20 pop it could be useful for germination which 66% would be good to maybe note that data each time" and "It would be
  nice to see when it's first run from seed and if it's being rerun"): a hunt's Edit takes Seeds popped and Sprouted, both
  optional (the Seeds step still never asks; Metrc keeps no seed batches here, only clone batches, so neither comes from
  it). Sprouted needs the seeds popped and is never more. With both, the hunt's heading, its Seeds card and its Pop step say
  "20 of 30 sprouted (67%)" (a Sprouted count also marks the seeds popped); with only the seeds, "30 seeds popped". Each
  change shows in the History and can be put back. In Each pheno, start to finish, run 1 is the seedling run (from seed)
  and each later run says "rerun" (or "fast track") under its number.
- **How a pheno is recorded** (Gianni, 2026-12-11: "yes" to the trimmers weighing each seedling pheno on its own line, and
  "just tags" to whether Nick and Liz also make a Metrc harvest per pheno): the trim sheets weigh each numbered seedling of
  a seed run on its own line, "<cross> #<number>" (the cross by its own or Metrc's name; "DM x ZB 7" without its # is
  Dark Matter x Zangbanger #7 too), so a pheno's seed run can be set against its reruns; the room's Phenos line is left
  for seedlings with no number. Nick and Liz type each pheno's seedling tag and its mom's tag, nothing more: no Metrc
  harvest of its own.
- **Veg room maps** (Gianni, 2026-12-10: "Can we make the veg room pages look a bit more like the grow room where we can
  see the shape of the room and what strains are in there (are there zones in veg? metrc)", then "Yes, build it" to the
  mockups): Metrc has no zones in veg, only rooms (23rd: Clone Room, Veg, Mom; 15th: Veg, Clone Rack, Veg Mom; 25th: Veg,
  Veg Mom; Olympic: Veg Room 1, Mom), and the API user sees no sublocations, so a Veg page shows each veg room's map
  (`cult_veg_maps`) beside its Strains, like a flower room's Room map and Strains, with Clone cuts and the veg schedule
  below. The strains the crew put on a table stand there (a strain on several tables splits its plants evenly; 'Moms'
  makes a table the mothers'); the strains nobody placed fill the tables nobody set, in the order they go to flower (the
  earliest planned flip first, then the most plants), each table's share by its floor area (`CM.vegPlace`); a room with no
  tables drawn fills its floor; what no table is left for shows under the map as Not on a table; moms with no moms table
  stay off the map (counted in the panel's line). **Edit tables** (room setup, never in Grower view): lines of a typable
  table box and a typable strain box (a refused entry keeps the old value), and the tables themselves: drag one on the map
  to move it (a quarter foot at a time; arrow keys half a foot, Shift two), its length and width, Turn, remove, Add a
  table (the room's most common size, the way most of its tables run, at the first free spot). It opens on what the map
  shows. Save keeps every change; History says each in words (tables added, removed, moved, turned or resized, the strains
  on tables changed) with Restore on each, and the map as first traced, asking first.
- **Pheno Hunts follow-ups and draft messages** (2026-12-11). Gianni approved publishing after review and testing.
  Strains → Pheno hunts shows the current stage and update, who is next, and an action on each row. A hunt page
  offers the same next step. All hunts keeps the stage groups and calls out work on an earlier run. Drafts filters
  to unsent requests and groups them by suggested recipient. `CM.huntHandoff` chooses one next action per hunt
  from the same run rows used in the list and detail. A later read can change or retire the draft.
  - Nick and Liz check the start, original numbers, seedling tags and mother tags. Skip seed counts. Leave
    routine flower, harvest and drying to the imports. Ask growers about room and harvest conflicts. Ask the
    trim team for missing individual weights and the source of unidentified samples. A broad rerun note with
    current activity and no earlier harvest can prompt a label check, never an assignment. View recent trim records
    shows up to 90 days of generic Phenos lines with placeholder harvests for reference, only in permitted rooms
    at the hunt facility or a room the notes identify uniquely. No weight is assigned from those hints.
  - Carlos checks outstanding numbered samples against existing tasting records. A lab result is separate.
    Scored numbers without decisions go to the decision lead. Keepers without links need the catalog editor.
    Reruns and fast tracks keep their original numbers. Completed work, unavailable data and automatic steps
    have no outgoing text. Unknown trim owners, scoring access and final authority still need verification.
  - Check-off users can review, edit, reset and copy the suggested text. No external draft, send, new task,
    score or decision is created. Edits are in memory for the tab, scoped by viewer, facility, hunt, run, task
    and outstanding numbers. A changed request invalidates old text. Copy checks the current records and access.
    Grower view and read-only users cannot prepare or copy drafts.
  - Visible active hunts read each permitted harvested room through `cult_room_history` even when collapsed,
    sharing the cache and lab feed. Refresh covers the list. Only opening a tagged hunt, its runs or its action
    requests its plant trace. Trim grams and the sheet tab stay with the harvested run. Shared estimates stay
    separate from individual weights. Scoring shows an explicitly numbered line as a read-only hint. Preserve
    manual entries and display conflicts or failed reads. A prior run's trim and decisions never fill a later run.
- **Trim follow-ups and sheet selection** (2026-12-11). Nouri manages trim. Route missing sheets, sample
  lists, weights and uncertain trim sources to Nouri. Keep the editable draft behind Ask Nouri. No automatic
  delivery or change to login permissions. This supersedes the earlier trim contact and reference-only view.
  - Compare trims opens the permitted rooms’ last 90 days of room history. Show the harvest and trim dates
    together. Rank named matches and the unique room mentioned in the notes ahead of a facility alone.
    Keep reversed crosses separate. A newer crop can be awaiting its own sheet without identifying the hunt.
  - Opening a trim shows its counted rows. Staff can choose the cross, a numbered line or a pooled Phenos
    line with a matching or unresolved placeholder harvest. Other strains stay visible for context. Choosing
    a row can narrow the draft. Only Confirm link saves. Recheck access, the current hunt and the exact sheet
    first. A changed or ambiguous row blocks confirmation. Use the existing audited hunt notes for the run,
    room, harvest day, sheet dates and row label. Reopen the linked row from the list or hunt. History can
    restore prior notes. This reference never supplies sample numbers, grams, plant tags, lab links or aliases.
    Preserve the original facility, grower records and any later direct evidence.
  - For linked harvests use the posted sheet first, then the matching cycle’s calendar including manual moves,
    then the room’s prior drying and trim durations. Wait two full Los Angeles days after the final expected
    day before suggesting a missing-sheet draft. Recheck on the next data refresh. Exact results can advance
    immediately. The room’s general alert schedule is unchanged.
- **Pheno hunt calendar** (2026-12-11). Strains → Pheno hunts → Calendar (`#strains&hunts&calendar`)
  follows Overview’s Next dates with one row per hunt run. Facility and search apply to Upcoming, Room dates,
  No dates and Past runs. A cross opens its hunt, a day or week lists milestones, and a stage opens its dates,
  sources and current handoff. The chart uses LA dates, with Days and Weeks, a Today marker and pinned labels.
  - **Date guides and Stage dates** (2026-12-15). Days uses Schedule’s 24 px columns, alternating shading,
    Monday lines and an exact day or range guide on hover and keyboard focus. Weeks keeps daily positions.
    The date header opens all starts and continuing spans, including drying and every trim day. Distinct
    clone, test and decision dates stay separate. A late harvest keeps its original target and suppresses
    dependent forecasts. Draw the current flower bar solid through today and dashed through the day before
    the harvest target. Put the numbered marker on the assigned date, even when its caption is wider.
    Stage dates (`#strains&hunts&calendar&stageDates`) shows the same run events in columns or phone cards,
    with recorded sources, estimates, targets, scheduled dates and previews. Separate recorded decision
    dates from save dates. A diamond previews one same-site room option for both clone and flower.
    Keep the pinned next date empty for unassigned rooms. Compare rooms opens all alternatives.
    No schedule writes, room reservations, permissions or handoff changes.
  - Show the numbered steps as clickable markers on the timeline (2026-12-15). Put each on its known
    start date and stack close dates vertically. Move the stage text with its date when scrolling
    horizontally, even for long stretches of veg or flower. Keep the cross and next action in view.
    Projected steps have dashed outlines. The pinned stage opens the full list of 11 steps for that run,
    including undated steps. Keep that list available in No dates and By run. Room dates has no assigned hunt.
    Use the same records as Order of operations. Steps 1 to 5 belong to the hunt. Flower through Keeper
    belong to the displayed run. Distinguish waiting for a room from being in flower at step 6.
    A step opens its details and known dates. A preview or a scheduled date cannot complete a step.
  - Today's evaluations opens above Upcoming. Give each visible pheno and run its own result, including
    multiple runs scored today for the same number. Show the cross, facility, run, number, decision and
    score. Open the matching scorecard and original sheet. A score on a different run from the decision
    stands on its own. Keep By run for the grouped view, current steps and next action. Use the Los Angeles
    save date and fall back to an actual evaluation date for older records. Leave paper dates on scorecards.
    Mark matching run and day or week headers. Keep estimates out of result counts and preserve tab counts.
  - Keep the current stage and next date beside the cross as Upcoming scrolls. Date the individual steps
    when supported by the run. Label targets, estimates, room options and previews. A future cut date or
    flower date from an available same-site cycle is only an option. Show a missing clone date explicitly
    even if a flower date is available. Reruns go straight to Flower. Estimate Evaluation three days after
    the last trim day, or fourteen days after harvest when trim dates are missing. Suppress that estimate
    on conflicting or overdue cycles and once the evaluation is recorded. These dates never book a room.
  - Use the hunt’s own Metrc batches, tag trace and recorded runs. Current flower needs one matching room
    and cycle for a harvest target. Use Overview’s room schedule, including task moves and the usual drying
    and trim intervals. Preserve a missed target. A confirmed trim needs the matching run’s sheet or staff
    link. Keep the existing grace period before requesting a missing sheet. Don’t count a traced plant twice.
  - A recorded future move or unique same-site room plan naming this cross or an exact Metrc alias can
    place a planned move. Preserve parent order. A numbered rerun must use the numbers called for that run.
    Show other projected room cycles as options only. A diamond or Compare rooms previews a cycle in this tab
    until cleared or reloaded. Keep the same zoom and veg row order. Show the room, Change room and Undo
    preview beside the run. Offer Undo preview in Stage dates and the preview dialogs too. Clear all previews
    applies to the runs in the current filters. A hunt coming from No dates returns there on undo.
    A preview never books a room, writes a hunt, changes a draft or contacts the team.
- **Schedule** (2026-12-11; its tab and title are **Cult Schedule** since 2026-12-23, when Veg Schedule was added next to
  it: "Schedule" in the notes below is this page). The room timeline moved from Overview into `#schedule`. Show all active rooms in scope,
  every day, a vertical guide on hover, a separate harvest bubble after each flower bar and leaf pulls on their dates.
  Room columns stay visible. Stage labels scroll with their dates. Overview keeps its readings, tasks and Next trims.
  - The pinned columns (2026-12-15) show Room, Day, Harvest and Trim on one line. Show the current
    flower day once, with no start date. Use MM/DD for harvest and the first day of trim. Keep the
    full trim duration on the timeline. Reveal the light count and its existing edit control on row
    hover or keyboard focus and keep it visible on touch screens. Use the same run as the timeline, including previews.
    Keep the original harvest target visible when overdue, along with the Metrc warning. Once harvested,
    show the room state and recorded harvest. With no current run, label a dated next run as Planned.
  - Group rooms by facility with a 5-pixel left rail, tinted labels, a matching line across the dates and
    7 pixels between facilities. Keep 23rd St teal, 25th St blue, 15th St amber and Olympic purple even
    when only some sites are visible. Opening a facility's card highlights its rooms. Keep red conflicts visible.
  - Show every room without a separate vertical scrollbar in Schedule. Rows adjust from 42 to 54 pixels high.
    The grid scrolls sideways through dates. On short screens the page scrolls vertically, the dates stay below
    the navigation bar and conflict shortcuts bring the selected rooms into view.
  - Schedule alternates gray shading every day across week and month boundaries, with a thin line each Monday.
  - Schedule uses 24 pixels per day. Hovering over a task or its caption brackets the work with two vertical
    guides and highlights the start and end dates. One-day tasks show both edges. Drying ends where trim begins.
    Flower bars and the rest of the grid keep the single-day hover guide.
  - Use solid blue with white labels for active flower and a dashed blue outline for future runs in both themes.
    Keep the calendar header teal, completed runs gray and selected conflicts red.
  - On Schedule, a preview moves an automatic future start from the first day of flower through the end of trim.
    Keep occupied rooms, saved dates, clone cuts and transplants fixed. Reserve the day after harvest for cleaning.
    Use each room's actual calendar and cycle moves for both current and future leaf pulls, two days at 23rd
    and Olympic and one elsewhere. Without matching calendar tasks show days 18, 32 and 45 as estimates
    only. Trim starts ten days after harvest unless recorded or moved: drying is 10 days at every site, not each room's
    past gaps (the growers, 2026-12-18: "Can you make sure all facilities are 10 days dry ?"), unless a room editor gave the
    room its own (A room's usual days, above).
    The harvest is Metrc's, unless the room's HARVEST task was checked off up to 7 days before it: then the run was cut
    on the check-off's day (LA), its harvest shows that day and its drying counts from it (2026-12-18, of 25th Room 2's
    grower: "we harvested in the 8th of this month and trim start today 18, for some reason it says it starts on the 19";
    checked off 12/8, Metrc dated the batches 12/9; 23rd Room 3 was cut 12/8 and Metrc has 12/10; Gianni to the grower:
    "I'll just make it prioritize what you guys enter over Metrc"; a week covers a Metrc entry made after a weekend).
    HARVEST checked off while Metrc still has the plants in flower (from a week before the calendar's harvest day): the
    room's timeline shows the run drying from that day with its trim 10 days on, and the run line says "Harvested <day> ·
    Drying, marked complete in the app, not in Metrc yet".
    Every page shows the same harvest and trim (Gianni, 2026-12-18: "1 yes", to fixing the gaps the walkthrough turned up):
    a check-off is the harvest on the Overview (its day, harvest and trim cells, the room's pill, the facility's count in
    flower, the timeline), the room page (run line, Runs card, timeline) and the Schedule (table and chart), before and
    after Metrc has it (`CM.runCut`); it carries an open, unmoved calendar TRIM to 10 days after it (`tasks()`). A TRIM
    moved, started or marked done is the run's trim on the Runs card and room timeline too. The run cards keep their
    place through Mark clones cut, Save plan or a re-read (they had jumped back to the first card).
    The trim sheets still win once they have the trim (read hourly).
    Schedule reserves calendar days per projected trim by room (2026-12-13). Allow three days for
    23rd Rooms 2 and 3, one day for Imperial's 6 Lighter, and two days for 23rd Room 1, all three
    25th rooms, Imperial Rooms A and B and all three Olympic rooms. The 6 Lighter and Olympic
    allowances are estimates based on limited history. Keep three days for unlisted rooms.
    Dated sheets keep their recorded dates. This changes crew duration only, including on later
    forecast runs and after a date move. Drying capacity still frees up when trim starts.
    The last five completed, unambiguous full trims are available for context in the preview table.
  - Room cleaning is one projected day after the final harvest day. Show the cyan cleaning button above the
    drying bar. Cleaning moves with the run and has its own hover guides, day entry, card and preview date.
    Past cleaning dates are projections, with no completion assumed.
  - Compare all dated work inside the forecast window. One harvest crew handles one harvest,
    cleaning or leaf pull per day across all sites. The trim crew can work alongside them in different rooms.
    Count each conflict date once and highlight only the jobs involved. Show fixed, cleared and new overlaps.
  - **Trim staffing** (2026-12-12). Count every day of each trim across sites. Two trims in different rooms
    can run together. List those dates and rooms under Double trims and in the save review so extra staffing
    can be planned about a week ahead. Prefer fewer double trims only when conflict scores, start delays and
    leaf pull movement are tied. Flag three or more simultaneous trims in red. Same-room conflicts still apply.
  - **Check timesheets** (2026-12-12). Compare saved leaf pulls and harvests for the last four weeks and today
    with site activity from the Timesheets app. Show each day of a pull, the room status, Metrc harvest dates
    and any different checkoff date. Include the comparison on the corresponding Schedule cards. Deleaf/Harvest
    is one shared job code. A shift cannot establish which room or task was worked. Missing hours can reflect
    access or reporting delays. Never change dates, completion status, conflicts or payroll based on this check.
    The read in `supabase/cult-schedule-timesheets.sql` runs with caller permissions. Require both apps and
    exclude Grower view. Use the CA shifts visible in Timesheets, the per-shift job before the day title,
    and a known clock site for a generic job. Flag location discrepancies and open shifts separately.
    Include authorized crew sheets and off-cycle entries through the existing board functions. Show when crew
    sheets are outside this viewer's scope. Return only dates, facility codes, source flags and coverage.
  - Each site has one drying room, occupied from harvest until the first day of trim. A new harvest at
    that site can use it on the first trim day. Different sites can dry simultaneously. Group conflicts
    by facility, show each competing reservation through the day before trim and underline its full span
    including harvest. Keep the editable drying start separate from the day the room is reserved.
  - Suggest delays tries automatic starts zero to three days later. Use the same three-day ceiling for dragging
    and arrow keys. Fixed keeps starts in place. The default leaf pull window is two days either way relative
    to the run. Fixed keeps pulls on their target day. Keep both days of a two-day pull together.
    Leave saved, skipped, completed, already moved and in-progress tasks alone. Try nearby pulls together.
  - **Preview limits** (updated 2026-12-13). Show Max run start delay (default +3d), Leaf pull window
    (Fixed through ±5d, default ±2d) and fixed harvest timing. Undo restores the previous suggestion and
    its limits. Mark leaf pull windows wider than two days each way as what-if only. The manual editor
    and save limits are unchanged.
  - No new overlap days starts checked. Favor clearing dry room conflicts and penalize crowded dates.
    The bounded search can return a partial improvement. Show any remaining conflicts, including fixed dates
    with conflicting movable work. Suggestions, manual changes, undo and reset affect this tab only.
    Refreshing changed room dates or crew tasks invalidates old suggestions.
  - **Coordinated preview** (2026-12-13). Until timing is confirmed, all results from Suggest delays are
    preview-only, including results inside the usual limits. Keep the lock through further edits and Undo.
    Reset returns to the saved calendar. Independent manual edits and history remain available.
    Compare complete room calendars together in a local worker. Keep several candidate combinations of
    room starts, then place flexible one- and two-day pulls across rooms by date. Allow a pull on
    an otherwise clear day to move to make space. Leave today's work and earlier work alone. Protect
    drying rooms, trim capacity and fixed work. Minimize extra traveling crew-days, avoid stacking work
    or pairing harvests and cleaning, then prefer less movement. Double trims remain a staffing tiebreaker.
    A search result alone cannot prove an overlap is unavoidable. Only label extra crew-days as a minimum
    when the result meets the independent lower bound from nonoverlapping windows of required work.
    Show these periods and the remaining dates in the coverage dialog.
  - **6 Lighter** (2026-12-13). Its harvest can share a day with one traveling crew task in a different
    room. Show an amber staffing note and ask the scheduler to check travel time. A third job still flags
    a conflict. Keep the usual room, drying, cleaning, leaf pull and trim rules. No hours are assumed.
  - **Rolling 12-month forecast** (2026-12-13). On Schedule, show today in Los Angeles through the day
    before its next anniversary. Include Feb 28 at the end of a forecast starting Feb 29. Keep the history
    to the left. Month buttons jump to the first visible date of each month and count distinct conflict
    days within the window. Refresh as the local date changes, including when returning to the tab.
    Keep the existing room queue. Extend only rooms with a dated next run. Each later forecast uses the
    room's flower duration, recurring tasks and turnaround, starting after cleaning. Shift downstream work
    with the preceding harvest and preserve manually set dates. Count only work inside the year. The last
    run can be partial. Never split a two-day pull to optimize the last day.
    Compare the entire year when adjusting near-term dates, then test additional delays at later turnovers
    and place pulls across the year. Try redistributing holds between consecutive loads while protecting
    the original dates from new overlaps. Search both ways in harvest order and keep several alternatives
    at each step. Stop when the holds settle or after six rounds. Use only guaranteed near-term work for the
    coverage lower bound. Keep generated runs, their date edits and all suggestions in preview. They
    never create room plans or task records. Independent edits to existing plans keep their normal review.
  - **Fixed harvest timing** (2026-12-13). Suggest delays may hold each automatic future room load by
    up to the selected limit after its own turnover. Never move an active harvest or shorten or extend
    flower to clear a conflict. A later load moves its harvest by exactly the same number of days.
    Keep linked cleaning, drying and trim together and respect pinned dates. Try holds at multiple
    turnovers in the same room. Compare each candidate against the original calendar for new overlaps.
    Keep manual date corrections available to room editors. Suggestions stay preview-only.
  - **23rd St renovation** (2026-12-16). Schedule defaults to Skip 23rd. Optimize 25th, 15th and
    Olympic while reserving crew time for existing 23rd work, including pulls and post-harvest tasks.
    Keep explicitly dated 23rd starts fixed. Omit automatic starts and later projections there from
    the timeline, conflict totals and suggestions. All sites restores the full forecast. Keep each
    mode's preview and Undo separate in this tab. Switching modes never saves or deletes room plans.
  - Apply suggested schedule (2026-12-12) opens a review for room setup editors. Refresh the inputs and show
    each start, its downstream dates, leaf pull changes and remaining conflicts. Only Confirm and save writes.
    Save the original run key with the new flower date and each adjusted pull's calendar key with the approved
    cycle date. Leave recurring templates, prep tasks and existing plans alone. Reuse the regular room and task
    writers in one transaction. Reject stale reviews, unauthorized rooms and changes to protected work.
    Schedule history shows the latest 25 approvals, who saved them, the dates and any restore. Restore the
    whole batch only if the affected records are unchanged and still eligible. No messages are sent.
  - On Schedule (2026-12-12) the harvest takes its own day, with the date under a basket. Use scissors on
    the purple trim block and a leaf on each green pull with the flower day below it. Use the same icons in
    the legend. Each trim has one control spanning its booked days. Keep the scissors and start date
    inside that bar. Use a numeric date for two days and add the weekday when it fits. A single visible
    day shows only the scissors. Hover, the accessible label and the detail card give the full dates.
    Omit clone cuts from Schedule and its cards.
    Leave them in the room records, Overview and Veg Schedule.
    A red dot below the date selects only that day's crew and dry room conflicts.
    Highlight the booked tasks and their rooms in red,
    including every affected day of a leaf pull or trim. The room shortcuts above the grid reveal offscreen work.
    Press the dot again or the date in the corner to clear. The day number still opens all of that day's events.
  - **Schedule conflict navigation** (2026-12-13). Days by type counts distinct dates per pair of harvest
    crew tasks, dry room overlaps at a site, days with three or more trims, and same-room exclusions when
    present. Fixed shows conflicts between tasks that cannot move under the selected limits. A day can
    belong to several groups and counts once in the total. Keep double trims and permitted shared days
    for the small room in their existing staffing notices. Choose a group to jump to the first match,
    narrow the month counts and highlight only the affected jobs. Use the arrows, month buttons or
    date and room search to move between matches. All on this day expands a selection to other conflicts
    that day. Preview changes, undo and reset recalculate the counts. Navigation leaves dates unchanged.
  - Keep the Schedule filters directly above the timeline, below the month shortcuts and any conflict details.
    The filters apply in this tab. Select a type to see it alone, select more to combine
    them, and choose All or remove the last selection to restore the full timeline. Keep the selection through
    preview changes. A red dot temporarily reveals all affected work, including hidden types. Day details,
    conflict counts, delay suggestions and approval reviews always use the full schedule.
  - **Run dates** (2026-12-14). Flower and harvest cards show flower start, harvest (flower end) and the
    last trim day (run end) above the strain list. Show the source and weekday, with locks on recorded dates.
    Room setup editors can change eligible dates together in one preview and undo it in one step. Moving
    the last trim day shifts the entire trim block and preserves its duration. Keep linked dates automatic.
    Explicit corrections belong to the new flower cycle when the start changes in the same preview.
  - **Harvest past target** (2026-12-14). While a room is still in flower, compare today in Los Angeles
    with its calendar harvest target, including manual corrections. Show the target and flower day, task
    checkoff and latest Metrc plant count and sync time together. A checked task with an open flower
    cycle says Check Metrc. Today's projected date is for scheduling later work. Timesheet visibility
    and hours play no part in this flag. Leave the task, cycle and crew bookings unchanged.
  - **Manual dates** (2026-12-12). Room setup editors can preview a date from each Schedule card, including
    a previously saved date. Upcoming flower and future run
    starts must remain after today in Los Angeles, including when restoring. Keep recorded harvests, started
    work and trim sheets intact. The suggestion limits of three days for starts and two days for pulls do
    not apply to explicit editor dates. The start table also supports manual edits.
  - A moved harvest carries projected cleaning, drying and trim. Manually set dates stay fixed. Keep the
    entire pull before harvest, cleaning before the next run, and trim after drying starts. The drying room
    is reserved from harvest until trim starts even if drying is displayed later. Once drying has begun,
    its end is the trim date. Use the cycle's real calendar keys where available and reserved SCHEDULE|
    keys for dates without recurring tasks. Do not edit the recurring template.
  - Gold marks show changed dates and rooms. What changed compares the full preview with saved dates,
    including work that moves with a run. Undo goes back one preview action. Reset preview shows saved
    dates and can itself be undone. Only the confirmation in the review saves. History & restore handles
    saved batches, preserving previous manual dates, notes and existing run plans on restore.
- **Veg Schedule** (2026-12-23). `#vegschedule`, the tab next to Cult Schedule (Liz: "make us a "veg schedule" tab next to the
  schedule tab and have that display our veg layouts in the same format as the flower so we can see overlapping veg's in
  the same location please ... have it autofill each round"; Gianni: "we can have two schedule pages cult schedule and veg
  schedule"). The same timeline, rooms, facility colours, history and 12-month window. Limited reviewers don't get it.
  - A round before every run (`CM.vegRounds`): clones from the cut to the transplant, veg from the transplant to the day
    before the flower start. A lane is a flower room, since that is where the round goes. Solid under way, dashed to come,
    gray past. Each room's pinned columns show its next round: cut, transplant, flower start, and where it is.
  - **Autofill.** Every round follows its flower start, forecast rounds included, so a flower date moved on Cult Schedule
    and saved moves its round. A cut or transplant someone set wins: the run plan's, else the room calendar's CUT CLONES or
    TRANSPLANT, a check-off, or the day Metrc has the clones entered if that is 28 days or more before the flower start (a
    later one was entered late). Otherwise the cut is the room's usual days before the flower start, and the transplant is
    `CM.vegIn`: 21 days before the harvest that empties the room (the flower start less the turnover), never under 14 days
    after the cut, or the room's own number of days (A room's usual days, above). 21 is the median of the 48 rounds on the growers' sheet (VEG - ALL LOCATIONS) and what 23rd Room 3's and
    15th Room A's own TRANSPLANT CLONES days give. The old rule, 14 days after the cut, ran 3 to 4 days early. The same day
    shows on the room's Runs cards and timeline, and dates its veg tasks (`CM.vegSchedule`, day 1 the transplant).
  - **Overlap** (`CM.vegOverlaps`): two or more rooms of one facility in veg on the same day. Clones rooting don't count, nor
    does a room out the day the next goes in. Red under the bars, a red dot under the date, the days per location and month
    at the top, arrows and a typed date and room picker between them, and two lists at the bottom (Veg overlaps, Rounds).
    It is a fact, not a fault: no lane is flagged late and nothing suggests moving it.
  - **Early cuts** (Gianni, 2026-12-23: "yes, show the early Zangbanger cuts too"). A calendar task that starts CUT and isn't
    CUT CLONES is a cut of its own: today CUT ZANGBANGER, 7 days before CUT CLONES in 15th Rooms A and B and all three 23rd
    rooms. It has its own symbol and a bar named Zangbanger up to the clone cut. The next round's is the calendar's task,
    moved or checked off as it stands; later rounds put it as many days before their clone cut as the calendar does; a
    round already in flower shows one only if it was checked off, so none is invented. It never counts as an overlap and
    never moves the clone cut or the transplant. A room editor changes the next one's day from its card, saved and restored
    like the other dates. Add or remove one on the room's calendar and this page follows. One added with Add a task
    (words starting CUT, Every cycle) is on the rounds from its date on, never on one before it.
  - **Red strips say who with** (Gianni, 2026-12-23: "I don't understand the little unlabeled red squares"): inside when it
    fits, else beside the strip. No strip is left blank where there is any room for words.
  - Skip 23rd / All sites is one choice for both pages. Skip 23rd keeps 23rd's rounds already cut or planned (an early cut
    counts once it is checked off).
  - It draws saved dates only, never Cult Schedule's unsaved preview.
  - A planned flower start whose day has come stays on its room as "Flower start due <day>" until Metrc has the plants in
    flower (23rd Room 1, 12/22: Metrc's copy was days behind).
  - **Changing a date.** A room editor presses a cut, clones, transplant or veg on a round not yet in flower and picks a day.
    It is kept where the app already keeps it: the run's plan if that has the date, else the calendar's own CUT CLONES or
    TRANSPLANT (as Move to does, so the calendar moves too), else the run's plan. Forecast rounds, flower starts and clones
    already marked cut have no date to change here. A past day is allowed: it corrects the record. The server
    (`cult_schedule_apply`) takes one such date a save and refuses it if the date or the task changed meanwhile.
  - **Mark done** (2026-12-23). The next round's cut, early cut or transplant can be marked done from its card, from 14 days
    before it, by whoever checks off tasks, and undone there. It is the same check-off as the Overview's and the Veg page's. A
    transplant marked done is that day, or the day it was planned for if it was marked later (`CM.transplantChecks`), and keeps
    its day once the round is in flower.
  - History & restore is Cult Schedule's: one list for both pages. A veg date restores on its own as long as it is still the
    day that was saved, whatever else the plan has gained since; a plan left with nothing on it is removed.
  - A date saved on the plan makes a plan row for that round. Its flower start stays automatic, but Suggest delays on Cult
    Schedule leaves a run with a plan where it is.
- **Calls & scores at the top of Pheno hunts** (2026-12-14). All hunts shows every active sample updated
  today in Los Angeles. Separate the current decisions into Keepers, Fast track, Reruns, Kills and Score only,
  with recent updates first within each group. A batch saved at once has one byline. Each result shows the
  cross, facility, run when scored, number and score. On days with no activity, show up to three groups from
  the past week. Show all includes older and undated decisions. Facility and Find apply here too.
  Each number shows its current call and latest complete score once. Press anywhere on a scored card to see
  the evaluation. The same scorecard opens from Show all, the run's total in a hunt, or the limited reviewer
  page. Open hunt and Edit score are separate actions for people with the corresponding access.
  - Keep the five ratings in paper order. Each contributes up to five points. Score key shows the paper scale.
    Show Look, Nose, Taste, and the four BLIC boxes with a check, an X or a blank as recorded. The paper weight
    stays separate from dry flower. Display the current call separately from the sheet's scores and notes.
  - View original sheet opens the full photo for the selected run. Original sheets on the list cycles through
    distinct pages for the visible hunts. The photo viewer supports zoom on desktop and phones.
  - Hunts by stage keeps a single set of column headings and gives each stage a colored heading and count.
    Collapse stages individually or together. Open every run also reveals the collapsed groups. Expand a
    cross for its full notes and runs. Drafts use the same controls by recipient.
  - Use the later of the score save time and the current call's recorded change. Keep the paper day on the
    hunt. A note, tag or weight edit cannot move an old call up. `supabase/cult-call-stamps.sql` reads the
    latest stage change or first dated confirmation per visible active number from `cult_strain_edits`.
    Only the current stage, number's ID, save time and account name are returned. If unavailable, use
    `called` for decisions and `scored_at` for scores. Unconfirmed uploads stay out of the list.
- **Pheno evaluation photos** (2026-12-14). Open Strains → Pheno hunts → Upload evaluations or
  `#strains&hunts&upload`. The camera and file picker accept up to six sheets. Read sheets sends resized JPEGs to
  `cult-read-evaluation` for transcription using the existing Anthropic setup. A reviewer can resume a
  private draft after closing the tab. Confirming samples attaches the full reviewed sheet. Any held
  entries visible on the photo stay out of the sample records. The photos stay out of the room gallery,
  email and alerts. Enter by hand also works.
  Check each sample against the photo, choose the right run, then review the batch and explicitly confirm. Hold skips
  that sample. Score only preserves the existing decision. Unclear BLIC marks, conflicting verdicts, new numbers,
  changed decisions and score replacements require review. Paper grams stay in the notes unless confirmed as dry flower.
  Hunt suggestions respect parent order and ambiguity across facilities. Only a unique harvested run by the paper date
  can be suggested. A call to rerun by itself does not identify which run was scored.
  - Apply `supabase/cult-evaluations.sql` after `cult-strains.sql` and `cult-hunt-trace.sql` (reapply it if those
    triggers are reinstalled). Deploy `cult-read-evaluation` with JWT verification. It verifies the signed-in caller's
    access and returns suggestions only. Check with `node tests/cult-eval-reader-check.mjs` and the regular page check.
  - Existing hunt editors work in their assigned sites. A separate private assignment in `cult_eval_reviewers`
    can give a staff account only the review screen and scoring access for named sites without general room access.
    No assignment is seeded here. Keep accounts, photos and transcriptions out of this public repo.
    `cult_eval_context` returns active hunt details for comparison. `cult_eval_confirm` checks permissions and versions,
    records changes in hunt history and saves the approved rows together. A conflict aborts the whole batch for review.
  - Apply `supabase/cult-eval-sheets.sql` after `cult-evaluations.sql`. The photo path uses
    `cult_eval_confirm_sheets` to run the same confirmation and link the JPEG to each approved run in one
    transaction. The private tables deduplicate identical images by facility scope and keep earlier links.
    If a number or scorecard changes, its original remains available with a warning. `cult_eval_sources`
    lists metadata only. `cult_eval_photo` rechecks the run and all facilities on the page when opened.
    Limited reviewers see active hunts only. Include held rows in facility checks. An unresolved facility
    requires access to all sites. Never put images, transcriptions or private imports in this repo.
- **Limited Pheno calls access** (2026-12-14). A reviewer with no general Cultivation access lands on
  Pheno calls, with numbered samples in active hunts at their assigned sites. They can upload evaluations,
  enter scores, or confirm a dated decision on an existing number. Direct calls preserve the whole run and
  all scores. Keep linked keeper calls locked. The standard evaluation checks apply to uploaded samples.
  Reviewer weights stay in evaluation notes. The server hides the actual dry weight and rejects weight changes.
  - Apply `supabase/cult-evaluations.sql` then `supabase/cult-evaluation-schedule.sql`. The optional
    `can_schedule` flag defaults to false. When enabled, the same reviewer sites get a read-only
    12-month Schedule with room names, dates, stage status and moved tasks. Older starts can be estimated.
    Keep staff, hours, full plant and harvest records, yields, notes, edit controls and room links out.
  - Set the limited assignment by user ID in private SQL. Leave `cult_access` empty for this person.
    People shows the assignment to admins. An ordinary Cultivation grant supersedes the limited path.
- **Read-only Cultivation with Pheno evaluation uploads** (2026-12-16). Set `cult_access.eval_viewer`
  explicitly in private SQL for this role. It uses the normal app at the assigned facilities. Only
  evaluation sheets, their review and private drafts are writable. Keep photo uploads, shared alert
  timestamps, direct calls, dry weight edits and all worker permissions off. People shows both
  View only and Pheno evaluations. A grant of work, setup or checklist editing clears this role.
  Trim Yields has its own read flag. Leave Timesheets unassigned. No limited reviewer row is needed.
  Apply the access changes in `supabase/cultivation.sql` before `supabase/cult-evaluations.sql`
  and `supabase/cult-photos.sql`.
    The session check detects revoked access and changes to sites or Schedule visibility. No notifications.
- **Someone outside Wizard Trees, view only** (Gianni, 2026-12-29, asked for a view-only login for an outside consultant).
  An address from another company opens this app only when its `cult_access` row is marked `guest`, in private SQL from his
  Mac: never from the page, never in this repo. A guest is always `eval_viewer` (the table's own check) with no work, setup,
  checklist or admin permission, and sees what a view-only Wizard Trees login sees at their facilities: `cult_can_view` is
  staff or `cult_guest()` (the confirmed address on the list, never an admin), and `is_staff` stays false for them, so the
  other apps don't open. They save nothing: the save functions refuse them, `cult_scope_guard` and `cult_eval_scope_guard`
  refuse every write ("View only: nothing is saved"), and they get no evaluation uploads (`cult_eval_sites`, `canEvaluate`).
  Trim Yields is its own permission. No emails or alerts go to them.
  - People: tagged Outside · view only. Change access offers their facilities, Trim Yields and which alerts; the server
    refuses anything more. Add a person, with an address already marked, makes the login and sends it (`cult-account`,
    `guestMail`; the invite still copies Gianni). Remove access, Sign out everywhere, Reset password and Delete login work
    as for anyone.
  - To let another in: a `cult_access` row with `guest` and `eval_viewer` true, `can_work` false and their facilities, in
    `~/claude-sql/pending/`; then Add a person. Ask Gianni first, each time.
- **Estimated call dates** (2026-12-14). In Pheno hunts → Calls & scores → Show all, an undated
  decision can show Est. call and the calculation beside it. Use the last matched trim day or confirmed
  trim link plus three calendar days. Fall back to a single completed harvest plus 14 days when there
  is no trim date. Use the run carrying the decisions at that facility, even if a rerun has begun.
  Keep uncertain or future estimates undated. These provisional dates never change saved calls, scores,
  activity order, counts, drafts or reminders.
- **Overview / Next dates (2026-12-14).** Restore the four green cells in each
  room row between its name and Air. Day of flower shows the current stage,
  Clone cut uses the next run, and Harvest and Trim use the room's current
  dates. Completed dates show a check. Veg and dry rows leave the four dates
  blank with dashes. Keep the full timeline and crew checks on Schedule.
- **Room lights (2026-12-14).** Room setup editors can click the light count
  on the Room map, Overview or Schedule. Type a total or use + and −, adjust
  the suggested split by table, then Save lights. The suggestion follows the
  existing proportions, falling back to table area. Zero is a valid count.
  A saved count stays with the physical tables through zone changes. It feeds
  the map, capacity warnings, new blank plans and upcoming estimates. Changed
  tables use evenly spaced markers. Existing assignments, historical results,
  original diagrams and the light schedule stay intact. History can restore a
  previous split. Use automatic returns to the latest nonrepeat trim sheet,
  then the diagram or typed table counts, then zone assignments.
  Apply `supabase/cult-room-lights.sql` after `cultivation.sql` before publishing.
  `cult_fixture_set` checks room scope, setup rights and the room version,
  writes `cult_rooms.fixture_counts` and records changes in `cult_fixture_edits`.
- **Pheno hunt dates (2026-12-14).** The All hunts tab opens grouped by stage, with Progress and Last updated
  side by side. The date and time reflect the latest saved change to the hunt, a visible pheno, a run,
  a call or a score. Automatic data refreshes, estimated dates and unconfirmed uploads do not count.
  Use Los Angeles time and mark hunts created today as New. Last updated and Date added sort the
  filtered list across stages, newest first. Press the same choice again to reverse the order.
  By stage returns to the previous stage groups. The Drafts tab groups hunts by recipient. Show the latest
  update first within each stage, recipient and Done group, even after filtering or returning from a different
  sort. Keep the same choices above phone cards and leave Calendar and Evaluations & scores order independent.
- **Local preview:** on localhost only, `?demo=<file>.json` beside the page reads data from that file with no sign-in.
