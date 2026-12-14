# Shift Scheduler

## Business Rules (NON-NEGOTIABLE)

### 1. Full-Time Employee Hours
- All full-time employees **must** have at least **40 hours** scheduled per week.

### 2. Exact Staffing Per Shift
- Every shift requires **exactly 3 regular staff**.
- **First shift, Monday through Friday, also requires 1 dedicated Supervisor**: exactly 4 people in total.
- No other shift may have a fourth person. The limit applies throughout each shift, including overlapping extended duties and handoffs.
- Full-time hours and role requirements must be met within these limits; adding surplus employees is not an acceptable repair.

### 3. Shift Role Requirements
Every shift must include at minimum:
| Role | Count |
|------|-------|
| Medic | 1 |
| Scale | 1 |
| Other (Guard, 2nd Medic, or 2nd Scale) | 1 |

### 4. Optimization Goals
- **Speed** — schedules should be generated quickly
- **Efficiency** — minimize gaps, overtime, and unnecessary overlap
- **Simplicity** — easy to read, manage, and edit

### 5. No Same-Day Split Doubles
- Separate work blocks starting on the same date are prohibited, including first plus third shift. An eight-hour rest gap, correct weekly total, or willingness to work 16 hours does not waive this rule.
- Continuous 12-hour duties and authorized back-to-back doubles remain permitted under their existing eligibility and fatigue limits. Extended-shift display mirrors and adjoining handoffs count as one continuous block; overnight duties keep their start date.
- Generation, repair, manual edits, fatigue warnings, and publication use the same rule. Existing drafts with a split double must be repaired before publication; hours and exact staffing requirements still apply.

---

## Files
- `ShiftScheduler_latest loop.html` — the application (standalone HTML)
- `archive/` — the first-commit React prototype, kept for history only (see `archive/README.md`)

## Getting Started
Open `ShiftScheduler_latest loop.html` in a browser. **AUTOFILL** builds a week and
hands it to the optimizer; **Optimize** improves the current draft. Overtime always needs a manager's approval before it is applied.
How the optimizer works and what it proves: `docs/phase-2-optimization.md`.

## Comparing employee preferences and overtime

On a complete draft, choose **Compare preferences & OT** beside **Improve preferences**.
The comparison checks swaps, single transfers and two linked transfers of
regular shifts. If an option would remove someone's last shift, the comparison
also tries three linked transfers to keep everyone working. It leaves locked work, excluded employees, extended duties,
handoffs and supervisor posts in place. It considers up to eight additional
team overtime hours per comparison, subject to the existing employee limits.
AutoFill and Optimize keep their usual ranking.

Lower preference scores mean fewer weighted hours conflicting with requested
days off and preferred shifts. The team score also accounts for missed
requests in prior published weeks. Review individual hours, especially when
an employee would lose work. An alternative can be worth showing even with a
higher score if it keeps everyone scheduled. When both options keep everyone
working, extra overtime must improve the score to appear. The search is local
and does not guarantee an optimal schedule.

**Keep current draft** dismisses the comparison. A proposed week with any
overtime requires a named manager to approve all allowances before it can
replace the draft. Cancelling or declining any allowance leaves the draft intact.

## Weekly Excel Export
The standalone app's Excel preview and `.xls` download share the same layout and
data, laid out like the site's paper schedule: a green header with the week as
"Nov 29th-Dec 5th" and each day with its date; abbreviated names with their hours
(no line between them); rows banded white and grey; one blank row after the
first-shift group; a blank row, the `OT:` total and the date printed (yellow) at
the bottom; the yellow "Any changes to this schedule must be approved by a
Supervisor in advance*" notice; and the Medical / Overtime / Attention /
Requested Off legend. Calibri 16. The workbook prints landscape on one page.
Exports remain marked **DRAFT** (small text beside the legend); use the
publication workflow for an approved schedule.

| Code | Actual duty |
|------|-------------|
| `1` | 6 a.m.–2 p.m. |
| `2` | 2 p.m.–10 p.m. |
| `3` | 10 p.m.–6 a.m. the following day |
| `12A` | 6 a.m.–6 p.m. |
| `12P` | 6 p.m.–6 a.m. the following day |
| `1+2` / `2+3` | Consecutive 16-hour double |
| `10A-10P` etc. | Any other duty, with its actual times |
| `-` after a code | That shift's Scale (one per shift per day) |
| `x` / `Off` / `Class` | Not working / approved time off / training |

Early arrival and late stay are combined with the employee's actual duty interval:
only an exact 6–6 duty becomes `12A` or `12P`. Other hours retain explicit times.
Overnight duties appear on their start day; a pair half starting outside the week
is explicitly labeled in the nearest edge cell. Handwritten markings in the
reference are not reproduced.

Name and hours cells are blue for Medical-qualified people; a lighter blue day
cell is that shift's Medic (one per shift per day). Yellow marks a shift longer
than 8 hours; weekly overtime shows in the hours column and the `OT:` total
(every hour past 40). Dark green is approved time off
or a class; Attention (salmon) is a duty that conflicts with leave or a class.
Leave never hides assigned work. Below 40 worked hours the hours cell says what
makes up the rest (`36+PTO`, `32+Class`). Someone with no work, leave or class
that week has a blank row. The Employee Hours sheet separates worked hours,
approved PTO credits, total credits and overtime. Training times are shown but
excluded from the scheduler's worked-hour accounting. Historical exports use the
saved week's data.
