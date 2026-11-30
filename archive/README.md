# Archive

Files kept for history only. Nothing here is used by the application, the
tests or the tools, and nothing here is maintained.

- `ShiftScheduler_1_.jsx` — the React prototype from the first commit
  (March 2026). Archived on 2026-11-29 by management decision. It does not
  implement the current rules: its autofill fills slots greedily without rest,
  consecutive-day or 40-hour checks, and it has no extended shifts, handoffs,
  PTO, locks, overtime approval or publication records. It also reads and
  writes the old `shift_employees` / `shift_schedule` storage keys, so do not
  run it on the same site as the application. The application is
  `ShiftScheduler_latest loop.html`.
