# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Running the App

No build step is needed. Open `ShiftScheduler_latest loop.html` directly in a browser. Babel transpiles JSX at runtime via CDN.

- **Working file:** `ShiftScheduler_latest loop.html` (~11,800 lines) — the only HTML file; `ShiftScheduler_latest.html` was removed
- **Archived:** `archive/ShiftScheduler_1_.jsx` — the first-commit React prototype; not used, not maintained (see `archive/README.md`)

## Architecture

The app is a single-file browser application using **Preact** (via CDN) with Babel for JSX. There is no bundler, no npm, and no server.

### Storage
State is persisted via a dual-storage strategy:
- **Primary:** `window.storage` (Claude artifacts runner API)
- **Fallback:** `localStorage`

Storage keys:
- `shift_employees` — employee roster array
- `shift_schedule_*` — weekly schedule data
- `shift_schema_version` — tracks migration state

The `usePersistentState(key, fallback)` hook wraps this logic and returns `[value, setValue, loaded]`.

### Scheduling Algorithm
The autofill system is a constraint satisfaction solver with multiple passes:
1. **FT-First Reservation** — reserves slots for full-time employees
2. **Weighted soft-preference scoring** — respects preferred shifts, days off, fatigue
3. **CSP autofill + bottleneck prioritization** — fills hardest-to-cover slots first
4. **Directed Local Search (smart swapping)** — post-fill optimization via swaps
5. **Complete search** (`createCompleteScheduleSearch`) — branch and bound over the duty menu; proves supervisor 12h days, seven-day weeks and total overtime, then `polishSearchWeek` improves the rest
6. **Optimizer** (`createScheduleOptimizer`) — what AUTOFILL hands its week to and the **Optimize** button runs (one mode, Balanced: stops 60 s after the last better week, 4 minutes at most): a validated pool of weeks, adaptive large-neighborhood search that rebuilds parts of the week exactly with the complete search, plus the whole-week search for proofs; runs in a Web Worker (`createOptimizerRunner`, `runOptimizerWorker`). `coverageCapability` proves structural shortages first. See `docs/phase-2-optimization.md`.

All passes rank weeks with one lexicographic objective, `QUALITY` / `scheduleQuality` (per person: `employeeQuality`). See `docs/scheduling-intelligence.md` for the hierarchy, the audit and benchmark results, `docs/complete-search.md` for the search and `docs/phase-2-optimization.md` for the optimizer, roster feasibility and Phase II results. Benchmark changes with `node tools/bench-scheduler.js --repo <checkout> --out file.json` (budgets: `--budget nodes --nodes N` or `--budget time --seconds S`) and compare two runs with `--compare a.json b.json`. Exact offline analysis of one week: `tools/export-duty-model.js` + `tools/feasibility_cpsat.py` (OR-Tools CP-SAT). Browser check: `tools/browser-acceptance.py`.

The core is a plain `<script>`; `load-core.js` extracts it for Node and exports an explicit list of names — add new core functions to that list.

### Shift & Data Model

**Shifts:** `first` (0600–1400), `second` (1400–2200), `third` (2200–0600)
**Extended 12h:** Day (0600–1800), Night (1800–0600)
**Positions:** Guard, Scale, Medical (+ Supervisor on first shift Monday through Friday)

Schedule is keyed as `"Day__shiftId"` (e.g., `"Monday__first"`), mapping to an array of `{ employeeId, position }` assignment objects.

Employee objects include: qualifications, employmentType, unavailableDays, blockedShifts, requiredShift, overtimePref, willing16h, inTraining, swingEligible, crossShiftOT, and more. See `roster-backup-current.json` for the full shape.

**Schema version:** managed by `SCHEMA_VERSION` constant; migrations live in `EMP_MIGRATIONS`.

### Business Rules (Hard Constraints)
- Full-time employees must have ≥ 40 hours/week
- Every shift requires exactly 3 regular staff; first shift Monday through Friday requires 1 additional dedicated Supervisor (4 total). No other shift may exceed 3 people, including partial overlap from extended duties and handoffs.
- Every shift must have 1 Medic, 1 Scale, and 1 other (Guard/2nd Medic/2nd Scale)
- Overtime requires explicit approval (OvertimeModal workflow)
- The site has one Supervisor-qualified employee; a Supervisor-qualified employee works weekday first shift only in the supervisor post (`supervisor_slot` policy; confirmed by management 2026-11-29)

### Management settings (soft rules)
- Overtime distribution default: **Volunteers first** (`DEFAULT_OVERTIME_DISTRIBUTION`); Balanced and Even remain selectable in Settings. Ranks below total overtime, so it never adds overtime.
- **Most overtime per person** (`cfg.maxOvertimeHours`, `weeklyHourCeiling`): no cap by default, or 4–24 h. When set it is a hard rule (`overtime_cap`) for everyone; only a manager-agreed waiver on a duty bends it.
- **Shift overlapping a carried-over shift** (`cfg.carryInOverlap`): `error` (default; rule `carry_in_overlap`) or `allow` (both kept; coverage counts the person once per hour).
- **Search focus** (`cfg.searchFocus`, `SEARCH_FOCUS`, `focusedQuality`): `standard` (default, the `QUALITY` order) or `fewest-changes`: after total overtime, preference conflicts, then day changes (changes from the grid plus shift switches), then doubles, spread, rest and breaks. Everything up to overtime keeps its place. Used by the optimizer's ranking, `polishSearchWeek`, `explainRanking` and the Weeks found list.
- **Weeks found to keep** (`cfg.weeksToKeep`, 6 / 12 / 20, default 12): the optimizer lists that many distinct weeks (`kept`); its working pool stays at 6, so the search itself is unchanged. The list sorts by best, fewest preference conflicts, fewest day changes or least overtime (`sortFoundWeeks`; complete weeks first). Changes from the grid count nothing when the grid was empty.

### Key UI Components
- `ScheduleGrid` — main weekly grid with slot assignment
- `EmpPicker` — modal for assigning employees to slots
- `EmployeeManager` — add/edit/remove employees from roster
- `OvertimeModal` — approval flow when employee would exceed 40h
- `UnderHoursBanner` — warns when full-time employees are under 40h
- `ThemeCtx` — dark/light theme provider

### Schedule output
The Excel export (`buildScheduleExportModel`), its preview, the Weeks found view and the printed publication mark one Medic (blue day cell) and one Scale (`-` after the shift code) per shift per day, chosen by `shiftRoleHolders` (stable for a given week).

The Excel export and its preview follow the site's paper schedule (photo of the Nov 29–Dec 5 sheet, 2026-11-29): green header (`Nov 29th-Dec 5th`, superscript ordinals), Calibri 16, white/grey banded rows, blue name and hours for Medical-qualified people, lighter blue Medic day, dark green `Off` / `Class`, one blank row after the first-shift group, `OT:` total and yellow date, the supervisor notice and the legend. Yellow marks a shift longer than 8 hours (`SCHEDULE_EXPORT_YELLOW_OVER_SHIFT_HOURS`); weekly overtime shows in the hours column and the `OT:` total; salmon only for conflicts with leave or class. The cell model carries `borders`, `italic`, `size`, `indent` and rich-text `parts`; each day cell has a `mark` (`medic`, `overtime`, `attention`, `leave` or empty).

## Rosters
`fixtures/roster-2026-11-29.json` is the current operational roster (15 people: the 13 of 2026-10-15 with L. Hillenburg's spelling corrected, plus M. Gilchrist, full-time Guard, and J. Boerder, inactive part-timer listed in `excludedFromAutofill`). `fixtures/roster-2026-10-15.json` (13 people, exported 2026-11-27) is benchmark scenario `real-current`. `fixtures/roster-2026-09-27.json` is the previous 12-person roster (`real-0927`).

## Roster Backup
`roster-backup-current.json` is a versioned snapshot. Format: `{ version, exportedAt, employeeCount, employees[] }`. Current version: `v35.2-csp`.
