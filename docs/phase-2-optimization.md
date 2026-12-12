# Phase II: advanced optimization and operational reliability

Branch `improve/phase-2-optimization`, built on `0875f36` (the November 25
branch `improve/scheduling-intelligence`, PR #9). Business rules are unchanged:
no hard constraint was relaxed, nothing is waived automatically, overtime still
needs a manager's approval and publication review is unchanged.
Management decisions of 2026-11-29 are applied (§9): one supervisor-qualified
person, overtime to volunteers first, one optimizer mode (Balanced), and the
old React component archived unchanged in `archive/`.

## Summary for management

- **Current roster (13 people, saved 2026-10-15, with S. McCall).** Every
  position and qualification can be covered. An independent exact solver
  proves the least possible overtime is **48 hours a week, at most 8 hours per
  person**, with no doubles and everyone with a day off. Autofill alone leaves
  a full-timer 8 hours short; the November 25 app typically ends at 56 hours
  with a double shift. Given two minutes, the new optimizer reached the proven
  48-hour minimum in 2 of 3 runs (otherwise 56 hours) with no doubles; in the
  node-budget runs that reached it, the app itself proved it optimal (§6).
- **September 27 roster (12 people).** Proven: 40 Scale hours a week on weekday
  first shift (06:00–14:00) cannot be covered by anyone with these
  qualifications and availability, and no schedule can avoid at least 88 hours
  of overtime. The smallest fix is to cross-train one of J. Parks, T. Bentley,
  O. Anderson or T. Saunders for Scale, or to let L. Hillenburg or D. Pete also
  work first shift (§5).
- **Optimizer.** AUTOFILL now hands its week to an optimizer that rebuilds parts
  of the week exactly (adaptive large-neighborhood search) alongside the
  existing whole-week search, in a background Web Worker. One mode for every
  run (Balanced). Every result states what is proven and what is not.
- **Decisions (2026-11-29), applied:** one supervisor-qualified person (the
  supervisor-only rule stays); overtime goes to volunteers first; always
  Balanced; old React component archived. Still open: carry-in rows (§9).
  Effect of volunteers first on the current roster: overtime for people who
  did not ask falls from 20–28 h to 8–12 h a week, and L. Hillenberg and
  C. Hefron carry most of it (up to 20 h each in two minutes); total overtime reached the 48-hour minimum in
  1 of 3 two-minute runs (Balanced: 2 of 3) (§6).

## 1. Baseline

The work starts from `0875f36` as pushed (verified against the remote). The
November 25 records are preserved unchanged
([benchmarks/2026-11-25-comparison.md](benchmarks/2026-11-25-comparison.md));
the November 25 code was re-measured here with the new benchmark tool and the
same scenarios, and its results match the earlier record (for example 8 h, 16 h
and 88 h of overtime on `synth-15`, `synth-pto` and `synth-tight`, 88 h on
`real-0927`). The golden snapshot (31 autofill and repair cases) produces
identical schedules on both versions; only the stored quality values changed,
because the work-pattern measures are now calendar-accurate (§3).

## 2. Audit

### Confirmed defects (reproduced; regression tests in `test-phase2-optimization.js`)

| # | Defect | Effect | Fix |
|---|---|---|---|
| 1 | **Carry-in dropped by the search.** `completeSearchSeed` kept locked extended duties but dropped carry-in records (last week's work running into Sunday). | The search staffed those hours again, even with the same employee as a row duplicating his own carried-in double; last week's hours were credited to this week and passed validation. | Carry-in records stay fixed in every search; they count for staffing and rest, never for this week's hours. |
| 2 | **Overtime floor ignored carry-in, locks and exclusions.** `overtimeFloorDetails` counted carry-in-covered hours as this week's demand and capped fixed (locked) duties by ordinary availability. | With the floor, the search claimed a **false proof** (8 h "optimal" where a 0 h week exists). | The floor subtracts carry-in coverage hour by hour (people and roles), credits each person's fixed hours, and gives excluded staff only their fixed work. |
| 3 | **"Neutral" overtime preference did not inherit the site default** in the objective and two autofill orderings (the rule checks did). | With the site default "preferred", neutral employees were ranked as non-volunteers. | `effectiveOvertimePref()` is used everywhere. |
| 4 | **Work patterns assumed next week repeats this one.** The pattern entry read the week cyclically (Saturday next to Sunday). | Saturday + Sunday off counted as a weekend even when next week's Sunday is worked; a Monday–Friday worker was assumed rested. | Calendar-accurate breaks (24/36/48 h) from actual work, last week's work when known, nothing assumed about next week (§3). The cyclic measure is kept for reporting only. |
| 5 | **Weeks found elsewhere did not bound the search.** A better week produced by polishing or another engine left the whole-week search hunting for weeks that could not beat it. | Wasted search; its "no better week" could not refer to the best week actually held. | `offerBound()` tightens the search's bound with any valid week; the message then says "no better week than the best already found". |
| 6 | **No search move targeted a full-timer short of 40 hours.** Region rebuilds kept each full-timer's current hours as the floor. | On the current roster autofill leaves a full-timer 8 h short and region rebuilds often could not repair it. | A *shortfall* neighborhood rebuilds the days a short full-timer could still work with a 40-hour floor. |

Found and fixed during development (not in the baseline): a region rebuild
could orphan a handoff whose source duty was cleared (the slot it covered is
now part of the rebuild); reproducible runs depended on wall-clock budgets
(cost is measured in search nodes); the whole-week search was starved of work
in reproducible runs (it now gets a fixed node share).

### Examined and not confirmed

- **Candidate cache keys** cover every input candidate generation reads
  (roster, rules, week, time off, availability, patterns, exclusions, fairness);
  fixed duties are applied after generation, so sharing candidates between
  searches of the same week is safe.
- **Touched slots / restricted candidates.** A region rebuild may use only
  duties touching its target slots; every slot that lost work (including
  through a cleared handoff source) is a target, so no slot is left uncovered
  by construction, and every rebuilt week is re-validated independently.
- **Luby restarts and floor termination.** Restart lengths grow without bound,
  and the floor stops the search only when the floor is a true lower bound
  (after fix 2), so proofs hold.

### Conflicts flagged for management

- **Supervisor on weekday first shift — decided 2026-11-29.** The policy check
  (`supervisor_slot`) lets a Supervisor-qualified employee work weekday first
  shift only in the supervisor post, so a second supervisor could not cover
  Scale there (§5). Management: the site has only one Supervisor-qualified
  person, so the rule stays as is and the "second supervisor" option is not
  pursued.
- **Carry-in rows — decided 2026-11-29: a setting** (§3, *Shift overlapping a
  carried-over shift*). Before: if a week's own schedule held a row overlapping
  that employee's carried-in duty, the search counted the row while saving
  dropped it. Now it is either a rule error (default) or allowed with both kept
  and counted consistently.

## 3. Optimizer

`createScheduleOptimizer` (core script, testable in Node) runs after autofill and
from the **Optimize** button:

- **Candidate pool.** Every week produced (autofill's, the whole-week search's,
  every rebuild) is polished, validated independently and offered to a pool of
  up to 6 meaningfully different weeks, ranked by the canonical objective. A
  week failing validation never ranks above a clean one; equal weeks are kept
  once. The best complete week bounds the whole-week search.
- **Adaptive large-neighborhood search.** Each iteration clears part of the
  best (sometimes another pooled) week and rebuilds it **exactly** with the
  complete search restricted to that area; ties on the searched objectives are
  broken by the canonical objective. Neighborhoods: one day, several days,
  weekend, one shift across days, the worst employees' duties, the worst
  pattern employees, people with the same qualifications, around a gap,
  **a full-timer's open days (shortfall)**, PTO days, extended duties and
  handoffs, random slots. Productive neighborhoods are chosen more often
  (reward per node or per second), a neighborhood's rebuild budget grows after
  three failures, and **every stall raises all budgets**, so long stalls get
  multi-day rebuilds that move overtime between several people (up to 6,400
  nodes per rebuild). Identical rebuilds are never repeated (tabu).
- **Completing the week comes first.** While no complete week is held, the
  whole-week search (which looks for any complete week first) gets a turn every
  iteration and a larger share, rebuilds start mid-ladder, and the idle stop
  does not apply.
- **Whole-week search** (`createCompleteScheduleSearch`) keeps running
  alongside for proofs.
- **Reproducible runs** use seeded choices and fixed work budgets. Autofill counts visits and candidate trials during backtracking, proposals during repair, and solver steps for relays. The optimizer evaluates operator cost in nodes. Browser time slices let the page handle input between batches.
- **Proof status, stated on every result:**

  | Status | Meaning |
  |---|---|
  | Proven best for selected objectives | Complete and valid; no week has fewer supervisor 12 h days, people without a day off or total overtime. Proven either by the whole-week search exhausting its tree, or (added 2026-11-29) because the week has none of the first two and its overtime equals the overtime floor, a lower bound for every week with these rules, locks and exclusions. Lower measures were improved, not proven. |
  | Best found | Complete and valid; not proven optimal. |
  | Locally improved | Only when the whole-week search is switched off (some tests). |
  | Proven infeasible | No complete week exists in the duty menu with these rules, locks and exclusions. |
  | Unknown | No complete week found yet; whether one exists is not known. |

  When some role hours are proven uncoverable (§4), the status adds that the
  week leaves only those hours uncovered, and the panel lists the shortage.
- **Balanced** stops after six rounds without improvement once it holds a
  complete week, or after 16 rounds in total. Each round counts even when
  only the whole-week solver can run. Choosing **Use best now** can change
  the result because it ends the run early.
- **Web Worker.** The optimizer runs in a Worker built from the page's own core
  script, so the page stays responsive; if a Worker cannot start it runs in
  short slices on the page. Pause, Resume, Cancel, Use best now, stale-input
  protection (inputs changed → nothing is applied), and page-side
  re-validation of the chosen week are kept; overtime is staged for approval.
- **Weeks found** lists the pooled weeks with the measures managers compare
  (positions, days off, overtime, max overtime, overtime not asked for,
  doubles, people without a 48 h break, quick turnarounds, shift changes,
  preferences, changes) and why each ranks below the best ("Ranks below: total
  overtime hours 64 vs 56; everything ranked higher is equal").

### Calendar-accurate recovery

Rest, breaks and shift changes use actual work: carry-in and the previous
published week when known; nothing is assumed about next week (an open break
at the week's end counts only the hours known). Pattern entry (`QUALITY.pattern`):
2 if no known duty-free break of 48 h+ (1 if a break at the week's edge already
has 24 h+ and may still become one), plus isolated calendar days off and
isolated worked calendar days (overnight work from the evening before makes a
day worked).

### Overtime distribution

Settings → *Overtime distribution* chooses how overtime is spread among people
allowed to work it (`QUALITY.spread`): **Volunteers first** (default since the
2026-11-29 decision; overtime of non-volunteers weighs far more, then as
Balanced), **Balanced** (squared overtime, volunteers at half weight),
**Even** (squared overtime, preferences ignored). Total overtime ranks above
this entry, so no setting ever adds overtime. Neutral
employees inherit the site default. Recent published weeks raise the weight of
people who carried overtime lately. None of these overrides No OT or approval.

### Overtime cap (Settings, added 2026-11-29)

Settings → *Overtime distribution* → **Most overtime per person**: No cap
(default), 4, 8, 12, 16, 20 or 24 hours a week (`cfg.maxOvertimeHours`). It is a
hard rule for everyone, volunteers included (No OT employees stay at 40 h):
the rule check reports `overtime_cap`, autofill does not pick past it, the
search bounds each person's hours by it, overtime approval cannot approve past
it, and a manual change that would pass it is refused. Like No OT, only a
one-time ask the manager agrees with the employee (a waiver on that duty) can
go past it; nothing is waived automatically. A cap below 8 h forces overtime
into 4-hour extensions, which is much harder to schedule: if no complete week
is found the status says so, and the gaps are listed. The exact model
(`tools/feasibility_cpsat.py`) honors the cap too.

### Medic and Scale marks on the schedule output (added 2026-11-29)

The exported schedule (Excel workbook and its preview), the in-app week view
and the printed publication mark one Medic and one Scale for every shift of
every day, so coverage of both roles can be checked at a glance: the Medic's
day cell is **blue**, and the Scale's shift code gets a **"-"** (`1-`, `2-`,
`3-`, `12A-`, `12P-`). `shiftRoleHolders` picks, among the regular staff on the
shift who hold the qualification (never the supervisor post or a trainee),
whoever covers the whole shift, then someone assigned that position, then
someone not already holding the other role, then one at random; the random
pick is the same every time for that week, so a re-export does not change.
When one dual-qualified person is the only holder of both roles, that cell is
blue and carries the "-". When a role is covered in two halves by 4-hour
extensions, both halves are marked; a role nobody covers shows no mark. Blue
takes precedence over yellow; a conflict with leave or training needs
attention (salmon). The name column stays blue for
everyone Medical-qualified, as before.

### Search focus, more weeks found, sorting (added 2026-11-30)

Management asked for more than six weeks to choose from, a way to sort them by
fewest preference or day changes, and a search that prioritizes those. Settings →
Schedule search: **Search focus** `Fewest changes` ranks preference conflicts and
then day changes (changes from the schedule on the grid plus shift switches) right
after total overtime, ahead of doubles, overtime spread, rest and 48h breaks; hard
rules, coverage, the 40-hour minimum, supervisor 12h days, days off and overtime
keep their place (management: overtime still first). **Weeks found to keep**
(6, 12 or 20; default 12) lists more distinct weeks; the search's working pool
stays at 6, so its behavior and benchmarks are unchanged (test: same best week and
iterations with 6 or 20). The list has a Sort by menu, and the week preview steps
through the shown order. With an empty grid, changes from the grid count 0.

### Export laid out like the paper schedule (added 2026-11-29)

Management sent a photo of the posted Nov 29–Dec 5 schedule and asked for the
export to look as much like it as possible (handwriting ignored). The Excel
workbook and its preview now follow it: green header with `Nov 29th-Dec 5th`
(superscript ordinals) and `Sunday / 29` day headers; Calibri 16; rows banded
white and grey, the blank rows included; name left and hours right with no line
between them, both blue (#B8CCE4) for Medical-qualified people; the shift's
Medic a lighter blue (#DCE6F1); `Off` (every leave type, no more `Vac`) and
`Class` (training, replacing `TRN`) in dark green; times with hyphens
(`10A-10P-`); one blank row after the first-shift group; a blank row, then
`OT:52` (italic) and the date in yellow; the notice "Any changes to this
schedule must be approved by a Supervisor in advance*" on a yellow band; and the
legend under the table. The code key and explanation rows were dropped (the
paper has none); the DRAFT marker stays, small, beside the legend.

Yellow marks a shift longer than 8 hours (management, 2026-11-29); weekly
overtime is not colored but shows in the hours column and the `OT:` total. Below
40 worked hours the
hours cell says what makes up the rest (`36+PTO`, `32+Class`; the 48-hour
person with a class shows just `48`). Off-shift and unusual-hours duties are no
longer salmon; Attention is kept for conflicts with leave or a class. A person
with no work, leave or class that week gets a blank row, as on the paper.

### Shift overlapping a carried-over shift (Settings, added 2026-11-29)

Work from last week can run into this week (for example Saturday's night shift
with a late stay into Sunday morning). Settings → *Carried-over shifts* decides
what happens when this week's schedule also has that person working during
those hours (`cfg.carryInOverlap`):

- **Rule error** (default): the check reports `carry_in_overlap`; generated
  weeks never contain it; a new manual row there is refused, and a proposal's
  unlocked copy of it is dropped on saving.
- **Allow both**: both duties are kept and saved. Coverage still counts the
  person once per hour, this week's hours count only this week's duty, and the
  rest and continuous-hour rules still apply to the combined stretch.

This replaces the inconsistency noted in §2 (the search counted such a row,
saving dropped it).

### Not done (documented)

- **Multi-week look-ahead.** Weeks are optimized one at a time; next week is
  never assumed. Fairness across weeks uses published history only.
- **Opportunity-adjusted fairness** (normalizing overtime by qualification and
  availability) is not implemented; history weighting is by hours only.
- **Distinct construction strategies.** Autofill remains the single construction;
  diversity comes from the rebuild neighborhoods and the pool.
- **In-app proof of a local gap** (e.g. a single-slot subproblem) beyond the
  hour-by-hour capability proof below.

## 4. Structural shortages

`coverageCapability` proves shortages before searching: for every hour it
counts the distinct people who could work it at all (rules, availability,
blocked and required shifts), and the distinct capable people per role. If an
hour needs more Scale or Medical (or the separate Supervisor) than anyone could
provide, those hours are proven uncoverable. This is a relaxation: it proves
less than the exact model in §5 (on the September roster it proves 20 of the 40
uncoverable hours, 10:00–14:00 on weekdays, so the app reports that week as
incomplete with an unknown status rather than complete within proven limits). The optimizer then treats a week
leaving only those hours uncovered as complete within proven limits, still
reports them as gaps (never waived), and explains them in the panel.

## 5. Roster feasibility (exact analysis)

`tools/export-duty-model.js` exports one week exactly in the app's own terms:
the complete search's duty menu, every pair of one person's duties the app's
rule checker rejects together, and three-duty chains breaking the
continuous-work cap. `tools/feasibility_cpsat.py` solves it with OR-Tools CP-SAT
lexicographically (uncovered role hours, supervisor 12 h days, seven-day weeks,
total overtime, most overtime on one person), and every solution is checked by
the app's own validator before it counts. Offline analysis only; the app does
not use it.

### Current roster (fixtures/roster-2026-10-15.json, 13 people)

| Measure | Exact optimum (validated) |
|---|---|
| Uncovered position/role hours | 0 |
| Supervisor 12-hour days | 0 |
| Seven-day weeks | 0 |
| Total overtime | **48 h** (proven) |
| Most overtime on one person | **8 h** (proven) |

Optimal hours: S. Shafer 48, H. Cameron 48, O. Anderson 48, T. Bentley 48,
J. Parks 44, L. Hillenberg 44, T. Saunders 44, C. Hefron 44, S. McCall 40,
L. Shepard 40, K. Messer 40, D. Pete 40, T. Beverly 16 (part-time). The
optimum uses six 12-hour halves and gives T. Beverly both her available
second shifts.

### September 27 roster (fixtures/roster-2026-09-27.json, 12 people)

Proven: weekday first shift needs Scale 06:00–14:00 and nobody available then
can cover it beyond the supervisor post: **40 role hours a week cannot be
covered**, with at least **88 h** of overtime, at most 20 h on one person, and
one seven-day week. Smallest interventions (each solved exactly and validated;
`tools/roster-interventions.js`):

| Change | Uncovered role h | 7-day weeks | Overtime | Max per person |
|---|---|---|---|---|
| None (current) | 40 | 1 | 88 | 20 |
| Cross-train J. Parks for Scale | **0** | 0 | 88 | 12 |
| Cross-train T. Bentley for Scale | **0** | 0 | 88 | 12 |
| Cross-train O. Anderson for Scale | **0** | 0 | 88 | 12 |
| Cross-train T. Saunders for Scale | **0** | 0 | 88 | 12 |
| Cross-train C. Hefron for Scale | **0** | 0 | 88 | 16 |
| Cross-train K. Messer for Scale | **0** | 1 | 88 | 20 |
| Cross-train L. Shepard for Scale | 40 | 1 | 88 | 16 |
| Second supervisor (cross-train J. Parks) | 40 | 0 | 88 | 20 |
| L. Hillenburg may also work first shift | **0** | 0 | 88 | 12 |
| D. Pete may also work first shift | **0** | 0 | 88 | 12 |
| H. Cameron may work first shift | **0** | 0 | 88 | 32 |
| Hire one full-time Scale/Guard | **0** | 0 | **48** | 12 |
| Hire one part-time Scale/Guard, weekday first only | **0** | 1 | **48** | 20 |

All rows are proven optimal for their changed roster. The second-supervisor
row does not help because of the supervisor-only rule (§2, §9). Cross-training
alone fixes coverage but not the overtime: 88 h is the minimum with 12 people.

## 6. Benchmarks

`tools/bench-scheduler.js` replays the page's pipeline in Node: autofill (attempts,
gap and completion repair, rebalancing, swaps, relays), then the engine — for
November 25 the complete search seeded with autofill's week, for Phase II the
optimizer from autofill's week, as the Optimize button runs it. These runs
(2026-11-27) used the **Balanced** overtime distribution, the default at the
time; the effect of the new default, Volunteers first, is measured separately
at the end of this section.
Every week is measured with the same independent metrics (`weekMetrics`,
computed from intervals only; calendar measures added in Phase II). Budgets are
equal for both: **search nodes** (whole-week search, plus region rebuilds for
Phase II; reproducible) or **wall-clock seconds after autofill**. One version
per core on a 2-core machine. Exact references come from §5 (CP-SAT, validated):
proven optima for `real-current` (48 h), `real-0927`, `anon-15` (8 h, at most
4 h per person), `synth-15`, `synth-pto` and `synth-noot`; feasible references
whose seven-day-week stage was not proven for `synth-tight`, `synth-scarce`
and `synth-volunteers`. New scenarios: `real-current` (the current roster),
`synth-scarce` (feasible but tight Scale shortage), `synth-volunteers`
(overtime needed, four volunteers, two refusals), `synth-locked` (a locked
12-hour pair the engines must keep).

Full tables, every metric: [benchmarks/2026-11-27-phase2-comparison.md](benchmarks/2026-11-27-phase2-comparison.md).
Means per week, November 25 → Phase II; lower is better. "Paired" compares the
leading objectives (errors, uncovered hours, full-time shortfall, supervisor
12 h days, seven-day weeks, total overtime, doubles, overtime spread) seed by seed.

### Real rosters, equal node budget (12,000 nodes, 6 seeds)

| Roster | Paired | Total OT | Max OT | OT not asked | Doubles | Reaches exact optimum | Time to best (median s) | Peak heap MB |
|---|---|---|---|---|---|---|---|---|
| Current (real-current) | **6 better**, 0 worse | 57.3 → **53.3** | 12 → 12.7 | 36.7 → 26.7 | 0.8 → **0** | 0/6 → **2/6** | 115 → 79 | 185 → 94 |
| Anonymized 15 (anon-15) | **6 better**, 0 worse | 32 → **22** | 8 → 7.3 | 32 → 22 | 0 → 0.2 | 0/6 → 0/6 | 4 → 41 | 190 → 104 |
| September 27 (real-0927) | equal | 88 → 88 | 20 → 20 | 69 → 67 | 0.3 → 0.3 | 6/6 → 6/6 | 34 → 50 | 91 → 76 |

On the current roster both runs that reached 48 h were also **proven** by the
app itself ("Proven best for supervisor 12-hour days, people with a day off and
total overtime"): once the optimizer offered the 48-hour week as a bound, the
whole-week search exhausted its tree. November 25 ended at 56 h with a double
in 5 of 6 runs and 64 h in one.

### Equal wall-clock budget (120 s after autofill, 3 seeds)

| Roster | Paired | Total OT | Doubles | Reaches exact optimum | Time to best (median s) |
|---|---|---|---|---|---|
| Current (real-current) | **3 better** | 56 → **50.7** | 1 → **0** | 0/3 → **2/3** | 144 → 91 |
| Anonymized 15 (anon-15) | **3 better** | 32 → **24** | 0 → 0 | 0/3 → 0/3 | 4 → 11 |
| September 27 (real-0927) | equal | 88 → 88 | 0.7 → 0.7 | 3/3 → 3/3 | 24 → 45 |
| synth-tight | equal | 88 → 88 | 0 → 0 | 3/3 → 3/3 | 9 → 20 |

### Three consecutive weeks (history and carry-in; 3,000 nodes, 4 seeds)

| Scenario (weeks) | Paired | Complete & valid | Total OT | Max OT | Doubles |
|---|---|---|---|---|---|
| Current roster (12) | **10 better**, 2 worse | 8/12 → **10/12** | 59.3 → 58 | 18.7 → **14.7** | 1 → **0.4** |
| synth-15 (12) | equal | 12/12 → 12/12 | 8 → 8 | 8 → 8 | 0 → 0 |

After the first week each version plans from its own history, so later weeks
are compared seed by seed but no longer from identical inputs.

### Synthetic scenarios, equal node budget (3,000 nodes, 20 seeds each, 140 weeks)

Both versions match the exact reference on every leading objective in all 120
weeks that have one (8, 16, 8, 88, 32 and 88 h of overtime) and give 8 h in all
20 `synth-locked` weeks, so they are equal there; both keep the locked 12-hour
pair in 20/20 weeks. Differences are in lower measures:
people without a 48-hour break fall slightly (e.g. `synth-locked` 9 → 6.7,
`synth-scarce` 8.8 → 7.8), shift changes rise (+0.9 to +2.8 per week except
`synth-locked`, −0.5).

### New default: Volunteers first (2026-11-29, current roster, 3 seeds)

Same seeds and budget, overtime distribution Balanced → Volunteers first.
Volunteers on this roster: T. Bentley, L. Hillenberg, C. Hefron, S. McCall
(L. Shepard has no overtime).

| Budget | Total OT | OT of people who did not ask | Most OT on one person | Reached 48 h |
|---|---|---|---|---|
| 120 s after autofill | 48 / 56 / 48 → 48 / 56 / 56 | 24 / 28 / 20 → **12 / 12 / 8** | 12 → **16–20** | 2/3 → 1/3 (proven in the app) |
| 12,000 nodes | 48 / 56 / 48 → 56 / 56 / 56 | 16 / 28 / 20 → **16 / 8 / 0** | 12 → **20–28** | 2/3 → 0/3 |

Volunteers first does what it says: overtime for people who did not ask for it
falls by half or more, and the volunteers carry it, mostly L. Hillenberg and
C. Hefron (up to 28 h on one person, a 68-hour week). Total overtime still ranks above
the distribution, so a 48-hour week always beats a 56-hour one; but the search
reached 48 h less often within the same budget, because rebuilds starting from
weeks that load the volunteers rarely find the different structure of the
48-hour week. The browser run with this default reached 48 h and proved it
(max 20 h). No rule limits a volunteer's weekly hours beyond rest and
consecutive-day rules; the manager sees every person's hours at approval.

### Overtime cap on the current roster (Volunteers first, 120 s, 3 seeds)

| Most overtime per person | Total OT | Most on one person | OT of people who did not ask | Reached 48 h (proven in the app) |
|---|---|---|---|---|
| No cap | 48 / 56 / 56 | 16–20 | 12 / 12 / 8 | 1/3 (1) |
| 12 h | 48 / 48 / 56 | 12 | 16 / 16 / 20 | 2/3 (2) |
| 8 h | 48 / 48 / 56 | 8 | 20 / 28 / 24 | 2/3 (2) |

Every week was complete and valid, and no one passed the cap. A cap trades
volunteers' load for overtime on people who did not ask; on this roster it
also helped the search reach the 48-hour minimum (the exact 48-hour week has
at most 8 h per person, so an 8 h cap costs no total overtime).

### Trade-offs and regressions, stated plainly

- **Lower measures.** Phase II ranks calendar rest (48-hour breaks, isolated
  days) above shift changes, and overtime above both. With less overtime it
  often uses more shift changes and quick turnarounds: `anon-15` 22 h instead
  of 32 h of overtime, but quick turnarounds 0 → 2.2 and shift changes 4 → 9.5
  per week. Overtime ranks higher by the agreed hierarchy; the table shows the
  cost.
- **Max overtime on the current roster** stays at 12 h even in 48-hour weeks
  (the exact model's 48-hour week has at most 8 h): under the Balanced overtime
  distribution volunteers count at half weight, so 12 h on a volunteer
  (L. Hillenberg in these weeks) can rank better than 8 h on someone who did not
  ask. Volunteers first (now the default) pushes further in that direction.
- **Runtime on easy rosters.** November 25 stops as soon as its search proves
  autofill's week cannot be beaten on the three searched objectives; Phase II
  keeps improving lower measures until its budget or idle limit, so a synthetic
  week took 12–30 s instead of 2–28 s (time to the best week was similar).
  The page used a 60-second idle limit at the time of this comparison.
- **Two multi-week weeks were worse** than November 25 (one left a full-timer
  short at 3,000 nodes where November 25 completed it; one has more overtime).
  At small budgets the outcome depends on which rebuilds run first.
- **The exact optimum is not always reached:** 2 of 6 runs on the current
  roster in 12,000 nodes, none on `anon-15` (best 16 h vs the 8 h optimum).
- **Memory:** peak heap per week is lower on the real rosters (e.g. 185 → 94 MB)
  and higher on easy synthetic rosters (18 → 52 MB) where November 25 stops
  early.
- **Fast mode** (since removed) varied between runs (48–64 h on the current
  roster in the browser runs); it stopped seconds after its last improvement.

## 7. Browser acceptance

`tools/browser-acceptance.py` drives the page in a real browser (Playwright),
seeded with the current roster in a fresh profile, page served from a local web
server. Chromium (Google Chrome for Testing 153, headless), final code after the
2026-11-29 decisions: **31 of 31 checks passed**, no page errors:

- Page loads with one Optimize button and no mode picker. AUTOFILL hands the
  week to the optimizer, which runs in a Web Worker. Pause stops progress
  (counters frozen), Resume continues.
- The finished week is complete and valid and is staged for overtime approval;
  on the current roster one run reached **48 h of overtime, proven best**
  ("overtime equals the lowest possible for this roster"), another 56 h (no
  cap; up to 24 h on one volunteer). Weeks found shows the
  comparison columns and why lower weeks rank below.
- Denying overtime leaves the schedule unchanged; choosing a listed week and
  approving overtime applies it (68/68 positions).
- The schedule persists across a reload. Removing an assignment and Undo work.
  Dragging a roster employee into the open slot works.
- Previous week and back keeps the live week. Saving a named week lists it.
- Excel export: preview, then the workbook downloads (the page's download
  fallback; the browser's native save dialog cannot be automated).
- Publication review lists blocking issues and overtime decisions; after the
  previous week is saved, the prior-week check confirmed and the overtime
  approved for that exact schedule, publishing succeeds and the saved
  publication prints (opened in its print window).
- Optimize runs and Cancel stops it without changing the schedule. Use best
  now stops a run and stages the best week for approval.
- Settings → Rules: the overtime cap (8 h selected) and *Allow both* for
  carried-over overlaps are selectable and saved; defaults restored.
- The Excel preview shows one blue Medic cell and one "-" Scale mark per
  shift per day.

The step-by-step report is in
[acceptance/2026-11-29-chromium.json](acceptance/2026-11-29-chromium.json).
Two harness issues were found and worked around, neither in the app: opening
the page as `file://` made Chromium under Playwright occasionally lose all
localStorage on reload (verified with instrumented storage: no script removed
anything), so the tool serves the page over HTTP; and a drag that has to scroll
mid-drag can freeze headless Chromium (the page's JavaScript was idle when
paused), so the tool uses a viewport tall enough to show the roster and the
whole grid together.

**Firefox** could not be installed in this environment (the Playwright Firefox
download and system packages are blocked). Run the same check yourself:

```
pip install playwright
python -m playwright install firefox chromium
python tools/browser-acceptance.py --browser firefox --out acceptance-firefox
```

It writes `report.json` and screenshots.

## 8. Tests

Full suite on the final code after the 2026-11-29 decisions (Node 22):
**419 tests, 419 passed, 0 failed** (including the golden snapshot: 31/31
schedules identical; its stored quality values were re-recorded for the new
overtime-distribution default). New tests
(`test-phase2-optimization.js`, run in CI) cover every defect in §2: carry-in
kept fixed, floor with carry-in, locks and exclusions, neutral preference
inheriting the default, `offerBound`, pool ordering independence and
validation ranking, reproducibility, never worse than autofill, explanations
and proof scope, locks and exclusions preserved through rebuilds, the
shortfall rebuild, the proof at the overtime floor (current roster, exact 48-hour week), the overtime cap (rule, waiver, ceilings, search) and both carried-over overlap settings, and `explainRanking`; `test-excel-export.js` and `test-publication.js` cover the Medic and Scale marks (one per shift, assigned positions first, distinct people, split coverage, supervisor post and trainees excluded, stable picks, the current roster's exact week, the printed publication) and the paper-schedule layout (title and ordinals, banding, group separator, footer, legend, blank rows, `+PTO` / `+Class`, yellow past 48 h). The calendar-pattern test was
rewritten for calendar semantics; the optimizer UI tests (pause, resume,
cancel, stale and replaced runs, commit and overtime staging, validator
rejection, Use best now, idle finish, canonical best, choosing a listed week)
replace the old complete-search panel tests.

## 9. Management decisions

Decided 2026-11-29 and applied on this branch:

1. **Supervisor on weekday first shift: one supervisor-qualified person.** The
   supervisor-only rule (`supervisor_slot`) stays; the second-supervisor
   option in §5 is not pursued.
2. **Overtime distribution: Volunteers first** is the default
   (`DEFAULT_OVERTIME_DISTRIBUTION`). Balanced and Even remain selectable in
   Settings; a site that saved a choice keeps it.
3. **Always Balanced.** The mode picker, Fast draft and Deep were removed;
   AUTOFILL and Optimize always run the one mode.
4. **Old React component archived** as `archive/ShiftScheduler_1_.jsx`,
   unchanged, with `archive/README.md` (§10).

5. **Overtime cap: a setting** (Most overtime per person; default no cap).
6. **Carried-over overlap: a setting** (Rule error by default, or Allow both,
   because sometimes both duties are needed).

Still open:

7. **September roster** — if it is still relevant: cross-train one Scale (or
   allow first shift for L. Hillenburg / D. Pete), and consider a hire to cut
   the 88 h overtime floor to 48 h.

## 10. ShiftScheduler_1_.jsx (archived)

The 679-line React component from the initial commit. It was not used by the
working page, the tests or the tools. Its autofill fills slots greedily without
rest, consecutive-day or 40-hour checks; it has no extended shifts, handoffs,
PTO, locks, publication or approval records; and it reads and writes the old
`shift_employees` / `shift_schedule` keys. On management's decision it was
moved unchanged to `archive/ShiftScheduler_1_.jsx` (history kept by `git mv`),
with `archive/README.md` explaining why it must not run beside the application.

## 11. Reproduce

```
node --test test-*.js && node test-golden-snapshot.js
node tools/bench-scheduler.js --repo . --scenarios real-current --seeds 1-6 --budget nodes --nodes 12000 --out new.json
node tools/bench-scheduler.js --repo /path/to/0875f36 --scenarios real-current --seeds 1-6 --budget nodes --nodes 12000 --out nov25.json
node tools/bench-scheduler.js --compare nov25.json new.json
node tools/export-duty-model.js fixtures/roster-2026-10-15.json > model.json
python3 tools/feasibility_cpsat.py model.json > solution.json
node tools/export-duty-model.js fixtures/roster-2026-10-15.json --check solution.json
```
