'use strict';
// Phase II regressions: carry-in and fixed duties in the search and its floor,
// effective overtime preference, the optimizer (candidate pool, bound sharing,
// neighborhood rebuilds) and its reporting. See docs/phase-2-optimization.md.
const test = require('node:test'), assert = require('node:assert/strict'), c = require('./load-core');
const fs = require('fs'), path = require('path');
const e = (id, extra = {}) => ({ id, name: id, employmentType: 'full-time', qualifications: ['Guard', 'Scale', 'Medical'], overtimePref: 'neutral', ...extra });
const a = (id, position = 'Guard', locked = false) => ({ employeeId: id, position, ...(locked ? { locked: true } : {}) });
const finish = (search, maxMs = 120000) => { const t = Date.now(); let r; do { r = search.advance({ maxSteps: 5000, timeSliceMs: 100 }); if (Date.now() - t > maxMs) assert.fail('fixture exceeded its budget'); } while (r.status === 'searching'); return r; };
const cfg = { minRestHours: 8, maxConsecutiveShifts: 7, maxConsecutiveNights: 7 };
// 13 full-timers (one supervisor) and a part-timer limited to two second shifts:
// 536h of room under 40 against 544h of coverage.
const tightRoster = () => [e('sup', { qualifications: ['Supervisor', 'Guard'] }), ...Array.from({ length: 12 }, (_, n) => e('e' + n)),
  e('p', { employmentType: 'part-time', maxShiftsPerWeek: 2, requiredShift: 'second' })];
// Last week's Saturday third, extended by e0 through Sunday first shift (a 16h double).
const carry = { carryIn: true, pairId: 'carry-in', day: 'Sunday', employeeId: 'e0', position: 'Guard', start: -2, end: 14, fromSource: 'regular' };

test('carry-in work stays fixed in the complete search and its coverage is not this week\'s demand', () => {
  const roster = tightRoster();
  assert.equal(c.overtimeLowerBound(roster), 8, 'without carry-in, 544h - 536h');
  const fixed = { ns: {}, autoExtShifts: [carry], handoffs: [] };
  assert.equal(c.overtimeLowerBound(roster, { fixed }), 0, 'carry-in covers 8 of Sunday first shift\'s hours; those are last week\'s');
  const r = finish(c.createCompleteScheduleSearch({ weekStart: '2026-09-06', employees: roster, cfg, extShifts: [carry], optimizeOvertime: true }));
  assert.equal(r.status, 'feasible');
  assert.equal(r.optimization.bestOvertime, 0, 'the old search dropped the carry-in and claimed 8h was proven optimal');
  assert(r.optimization.proven);
  // No row duplicates e0's own carried-in work (it would credit last week's hours to this week).
  assert(!(r.solution.ns.Sunday__first || []).some(x => x.employeeId === 'e0'));
  assert(r.solution.autoExtShifts.some(x => x.carryIn && x.employeeId === 'e0'));
  const issues = [...c.validateCoverage(r.solution.ns, roster, r.solution.autoExtShifts, r.solution.handoffs), ...c.validateAssignmentPolicy(r.solution.ns, roster, cfg,
    { extShifts: r.solution.autoExtShifts, handoffs: r.solution.handoffs })].filter(i => i.level === 'error');
  assert.deepEqual(issues, []);
});

test('the overtime floor counts locked duties outside ordinary availability and adds nothing for excluded staff', () => {
  const roster = [...Array.from({ length: 13 }, (_, n) => e('g' + n, { requiredShift: 'first' })), e('sup', { qualifications: ['Supervisor'] })];
  const free = c.overtimeFloorDetails(roster);
  // g0 is locked on third shift twice (a permitted exception to his required first shift).
  const ns = { Monday__third: [a('g0', 'Guard', true)], Tuesday__third: [a('g0', 'Guard', true)] };
  const withLocks = c.overtimeFloorDetails(roster, { fixed: { ns, autoExtShifts: [], handoffs: [] } });
  assert(withLocks.floor <= free.floor, 'fixed work can only add capacity');
  // An excluded employee contributes only fixed work.
  const without = c.overtimeFloorDetails(roster, { excludedIds: ['g1'] });
  assert(without.general.roomUnder40 <= free.general.roomUnder40 - 40 + 1e-9);
});

test('a neutral employee inherits the site\'s default overtime preference everywhere', () => {
  const emp = e('x', { overtimePref: 'neutral' });
  assert.equal(c.effectiveOvertimePref(emp, { defaultOvertimePref: 'preferred' }), 'preferred');
  assert.equal(c.effectiveOvertimePref({ ...emp, overtimePref: 'blocked' }, { defaultOvertimePref: 'preferred' }), 'blocked');
  // Quality halves the spread weight for people who (effectively) want overtime.
  const ns = Object.fromEntries(c.DAYS.slice(0, 6).map(d => [d + '__first', [a('x')]]));
  const spread = cfgArg => c.employeeQuality(emp, ns, [], [], c.collectCoverageIntervals(ns, [], []), cfgArg, {})[c.QUALITY.spread];
  // Default distribution (management decision 2026-11-29): volunteers first, so a
  // non-volunteer's 8h weighs 1000 per hour on top of the balanced 8² = 64.
  assert.equal(c.DEFAULT_OVERTIME_DISTRIBUTION, 'volunteers-first');
  assert.equal(spread({ defaultOvertimePref: 'neutral' }), 8064);
  assert.equal(spread({ defaultOvertimePref: 'neutral', overtimeDistribution: 'unknown' }), 8064, 'an unknown setting falls back to the default');
  assert.equal(spread({ defaultOvertimePref: 'preferred' }), 32, 'before the fix the neutral employee kept full weight');
  assert.equal(spread({ defaultOvertimePref: 'neutral', overtimeDistribution: 'balanced' }), 64);
});

test('search bound sharing: an offered week tightens the bound and an exhausted search proves it best', () => {
  const roster = ['a', 'b', 'c'].map(id => e(id, { employmentType: 'part-time', availableDaysOfWeek: ['Sunday'], requiredShift: 'second', overtimePref: 'blocked' }));
  const s = c.createCompleteScheduleSearch({ weekStart: '2026-09-06', employees: roster, cfg, targetSlots: ['Sunday__second'], optimizeOvertime: true });
  assert.equal(s.offerBound([0, 0, 0]), true);
  assert.equal(s.offerBound([0, 0, 4]), false, 'a worse value never loosens the bound');
  const r = finish(s);
  assert.equal(r.status, 'no-better');
  assert.match(r.reasons[0], /best week already found/);
});

// A synthetic 15-person week: autofill's result is the optimizer's starting point.
const { makePipeline, SCENARIOS } = require('./tools/bench-scheduler.js');
const pipe = makePipeline(__dirname);
const sc = SCENARIOS['anon-15'](), weekStart = '2026-10-11';
const quiet = f => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return f(); } finally { console.log = l; console.warn = w; } };
const autofill = quiet(() => pipe.runWeek(sc.employees, { cfg: sc.cfg, weekStart, seed: 1, searchNodes: 0, attempts: 2 })).final;
const ctxFor = (emps, extra = {}) => {
  const empTimeOffDays = c.buildTimeOffAvailability([], weekStart, null);
  const validateSchedule = (ns, x, roster, h) => [...c.validateCoverage(ns, emps, x, h).filter(i => i.type !== 'overstaffed'),
    ...c.validateAssignmentPolicy(ns, emps, sc.cfg, { extShifts: x, handoffs: h, empTimeOffDays, ptoHoursByEmployee: {} })];
  return { source: emps.filter(x => !(extra.excludedIds || []).includes(x.id)), accountingRoster: emps, cfg: { ...sc.cfg, ...(extra.cfg || {}) }, empTimeOffDays, ptoHoursByEmployee: {}, enrichedPatterns: {}, fairnessHistory: {}, validateSchedule };
};
const optimizerFor = (initial, extra = {}) => c.createScheduleOptimizer({ mode: 'balanced', seed: 7, deterministic: true, idleIterations: 1e9, maxIterations: extra.iterations || 12, weeksToKeep: extra.weeksToKeep,
  initial, searchInput: { weekStart, employees: sc.employees, cfg: sc.cfg, schedule: extra.schedule || {}, extShifts: [], handoffs: [], timeOffReqs: [], history: [], empPatterns: {},
    excludedIds: extra.excludedIds || [] }, context: ctxFor(sc.employees, extra), globalSearch: extra.globalSearch, operators: extra.operators });
const run = opt => { let s; do { s = opt.advance({ iterations: 1, searchSteps: 300 }); } while (s.status === 'running'); return s; };

test('candidate pool: the best week by the canonical objective wins, whatever order weeks arrive in', () => {
  const q = w => c.scheduleQuality(w, sc.employees, sc.cfg, {});
  // Two valid weeks with equal leading objectives: arrival order must not matter.
  const run1 = run(optimizerFor(autofill, { iterations: 6, globalSearch: false }));
  const other = run1.candidates.find(x => x.id !== run1.best.id && x.complete);
  assert(other, 'fixture needs a second valid week');
  const better = c.compareScheduleQuality(q(other.week), q(run1.best.week)) < 0 ? other.week : run1.best.week;
  const worse = better === other.week ? run1.best.week : other.week;
  for (const order of [[worse, better], [better, worse]]) {
    const o = optimizerFor(null, { globalSearch: false });
    for (const w of order) o.offer(w, 'test');
    assert.deepEqual(o.snapshot().best.quality, q(better));
  }
  // A week failing independent validation never outranks a clean one, even with less overtime.
  const broken = JSON.parse(JSON.stringify(better));
  broken.ns.Monday__second = broken.ns.Monday__second.slice(0, 1);
  const o = optimizerFor(null, { globalSearch: false });
  o.offer(better, 'test'); o.offer(broken, 'test');
  assert.equal(o.snapshot().best.errors, 0);
});

test('optimizer: reproducible, never worse than autofill, explains rankings, states proof scope', () => {
  const s1 = run(optimizerFor(autofill)), s2 = run(optimizerFor(autofill));
  assert.deepEqual(s1.best.quality, s2.best.quality, 'same seed and budgets, same result');
  assert(c.compareScheduleQuality(s1.best.quality, s1.initialQuality) <= 0);
  assert.equal(s1.best.errors, 0);
  assert(s1.best.complete);
  assert(['best-found', 'proven-selected'].includes(s1.proof.kind));
  assert.doesNotMatch(s1.proof.text, /all objectives/i);
  for (const cand of s1.candidates.filter(x => x.explanation)) assert.match(cand.explanation.text, /^Ranks below|^Equal/, 'listed weeks explain why they rank below the best');
  // The whole-week search's bound follows the best valid week.
  const o = s1.search?.optimization;
  if (o) assert(o.bound[2] <= s1.best.quality[c.QUALITY.overtime] + 1e-9);
});

test('optimizer: rebuilds keep manager locks and never move excluded employees', () => {
  // Lock two of autofill's duties and exclude one employee.
  const keys = Object.keys(autofill.ns).filter(k => autofill.ns[k].length);
  const locked = [keys[0], keys[5]].map(k => [k, autofill.ns[k][0].employeeId]);
  const excludedId = autofill.ns[keys[9]][0].employeeId;
  const initial = JSON.parse(JSON.stringify(autofill));
  for (const [k, id] of locked) initial.ns[k] = initial.ns[k].map(x => x.employeeId === id ? { ...x, locked: true } : x);
  const excludedDuties = Object.entries(initial.ns).flatMap(([k, rows]) => rows.filter(x => x.employeeId === excludedId).map(x => k)).sort();
  const s = run(optimizerFor(initial, { iterations: 10, schedule: initial.ns, excludedIds: [excludedId] }));
  for (const cand of s.candidates) {
    for (const [k, id] of locked) assert(cand.week.ns[k].some(x => x.employeeId === id && x.locked), 'lock kept in ' + cand.origin);
    const duties = Object.entries(cand.week.ns).flatMap(([k, rows]) => rows.filter(x => x.employeeId === excludedId).map(x => k)).sort();
    assert.deepEqual(duties, excludedDuties, 'excluded employee untouched in ' + cand.origin);
    // No temporary lock leaks into a candidate.
    const lockedCount = Object.values(cand.week.ns).flat().filter(x => x.locked).length;
    assert.equal(lockedCount, locked.length, 'only manager locks remain in ' + cand.origin);
  }
});

test('explainRanking names the entry that decides', () => {
  const v = o => { const q = Array(14).fill(0); for (const [k, x] of Object.entries(o)) q[c.QUALITY[k]] = x; return q; };
  const r = c.explainRanking(v({ overtime: 24, pattern: 9 }), v({ overtime: 32, pattern: 2 }));
  assert.equal(r.decidedBy, 'overtime'); assert.equal(r.better, 'first');
  assert.match(r.text, /total overtime hours 24 vs 32/);
  assert.equal(c.explainRanking(v({}), v({})).decidedBy, null);
});

test('optimizer: a full-timer left short of 40 hours is completed by the shortfall rebuild', () => {
  const Q = c.QUALITY, q = w => c.scheduleQuality(w, sc.employees, sc.cfg, {});
  // From autofill's complete week, give one 40-hour full-timer's regular duty to a part-timer or on-call employee.
  const hours = e => c.weeklyEmployeeHours(e, autofill.ns, autofill.autoExtShifts || [], autofill.handoffs || [], {}).creditedHours;
  let short = null;
  outer: for (const e of sc.employees.filter(e => e.employmentType === 'full-time' && hours(e) === 40))
    for (const [key, rows] of Object.entries(autofill.ns)) for (const a of rows.filter(a => a.employeeId === e.id && a.position !== 'Supervisor'))
      for (const p of sc.employees.filter(p => p.employmentType !== 'full-time' && (p.qualifications || []).includes(a.position))) {
        const w = JSON.parse(JSON.stringify(autofill));
        w.ns[key] = w.ns[key].map(x => x === a || (x.employeeId === a.employeeId && x.position === a.position) ? { ...x, employeeId: p.id } : x);
        const v = q(w);
        if (v[Q.hard] === 0 && v[Q.coverage] === 0 && v[Q.body] === 0 && v[Q.shortfall] === 8) { short = { week: w, id: e.id }; break outer; }
      }
  assert(short, 'fixture needs a week with exactly one full-timer 8 hours short');
  const s = run(optimizerFor(short.week, { iterations: 8, globalSearch: false, operators: ['shortfall'] }));
  assert.equal(s.best.quality[Q.shortfall], 0, 'the short full-timer gets their 40 hours');
  assert(s.best.complete && s.best.errors === 0);
  assert(s.operators.shortfall.newBest >= 1);
});

test('optimizer: last full-timer reaches 40 through a linked overnight repair within the original round', () => {
  // 6B's November draft, using one-based roster numbers. Employee 6 can
  // only take Tuesday second. Its guard needs another shift to stay at 40.
  const { employees, settings: cfg, excludedFromAutofill: excludedIds } = require('./fixtures/roster-2026-11-29.json');
  const id = n => employees[n - 1].id;
  const g = n => a(id(n)), m = n => a(id(n), 'Medical'), s = n => a(id(n), 'Scale'), sup = () => a(id(1), 'Supervisor');
  const grid = [
    [[g(14), g(11), g(9)],  [g(3), g(12)],       [g(10), g(8), g(4)]],
    [[sup(), m(2), g(11), s(3)],  [m(12), g(14), s(4)], [s(9), g(8), g(7)]],
    [[sup(), s(13), m(2), g(11)], [m(12), g(14), s(3)], [s(9), g(7), g(8)]],
    [[sup(), s(13), m(2), g(14)], [s(3), m(12), g(6)],  [m(10), g(7), s(9)]],
    [[sup(), s(4), m(2), g(13)],  [s(3), g(6), m(12)],  [g(7), g(10), s(9)]],
    [[sup(), g(2), g(14), g(4)],  [g(6), g(12), g(13)], [g(7), g(10), g(9)]],
    [[g(13), g(11), g(2)],  [g(6), g(1)],        [g(10), g(8), g(4)]],
  ];
  const ns = Object.fromEntries(grid.flatMap((row, i) => row.map((list, j) => [c.DAYS[i] + '__' + c.SHIFTS[j].id, list])));
  const handoffs = ['Sunday', 'Saturday'].flatMap(day => [
    { day, employeeId: id(8), type: 'early-arrival', position: 'Guard', sourceShiftId: 'third', targetShiftId: 'second', hours: 4 },
    { day, employeeId: id(11), type: 'late-stay', position: 'Guard', sourceShiftId: 'first', targetShiftId: 'second', hours: 4 },
  ]);
  const initial = { ns, handoffs, autoExtShifts: [] };
  const searchInput = { employees, cfg, excludedIds, weekStart: '2026-11-29' };
  const repair = nodes => run(c.createScheduleOptimizer(c.hydrateOptimizerConfig({
    initial, searchInput, globalSearch: false, operators: ['shortfall'], maxIterations: 1, budgets: { regionNodes: [nodes] },
  })));
  const small = repair(200);
  assert.equal(small.best.quality[c.QUALITY.shortfall], 8);
  assert(small.regionNodes <= 200, 'the linked attempts share the same budget');
  const result = repair(800), w = result.best.week;
  assert.equal(result.iterations, 1);
  assert.equal(result.operators.shortfall.nodes, result.regionNodes);
  assert(result.regionNodes > 200 && result.regionNodes <= 800);
  assert(result.best.complete && !result.best.errors);
  assert.equal(result.best.quality[c.QUALITY.overtime], 24);
  assert.equal(result.best.quality[c.QUALITY.doubles], 0);
  assert(w.ns.Tuesday__second.some(row => row.employeeId === id(6)));
  assert(!c.collectCoverageIntervals(w.ns, w.autoExtShifts, w.handoffs).some(i => excludedIds.includes(i.employeeId)));
});

test('optimizer: one extended day can reach the October 48-hour week without reopening a second day', () => {
  const { employees, cfg } = SCENARIOS['real-current']();
  // October 11 draft with 56 OT hours. Roster numbers start at one.
  const id = n => employees[n - 1].id;
  const grid = [
    [[11, 1, 9],      [3, 8],     [10, 4, 12]],
    [[1, 2, 3, 11],   [4, 5, 12], [7, 9, 8]],
    [[1, 2, 13, 3],   [6, 12],    [7, 9, 8]],
    [[1, 2, 13, 12],  [6, 3],     [7, 10, 9]],
    [[1, 13, 2, 11],  [6, 12, 3], [7, 10, 4]],
    [[1, 11, 13, 2],  [6, 8, 9],  [7, 10, 4]],
    [[13, 11, 2],     [6, 8, 9],  [10, 4, 12]],
  ];
  const ns = Object.fromEntries(grid.flatMap((row, i) => row.map((list, j) => [
    c.DAYS[i] + '__' + c.SHIFTS[j].id,
    list.map(n => a(id(n), n === 1 && list.length === 4 ? 'Supervisor' : 'Guard')),
  ])));
  // Only Wednesday's handoffs are editable, independent of the random day ordering.
  const handoffs = [['Tuesday', 13, 9], ['Wednesday', 12, 9], ['Sunday', 9, 12]].flatMap(([day, first, third]) => {
    const common = { day, targetShiftId: 'second', hours: 4, position: 'Guard', locked: day !== 'Wednesday' };
    return [{ ...common, employeeId: id(first), sourceShiftId: 'first', type: 'late-stay' },
      { ...common, employeeId: id(third), sourceShiftId: 'third', type: 'early-arrival' }];
  });
  const rebuild = budgets => run(c.createScheduleOptimizer(c.hydrateOptimizerConfig({
    initial: { ns, handoffs, autoExtShifts: [] }, globalSearch: false, operators: ['extended'], maxIterations: 1, budgets,
    searchInput: { employees, cfg, weekStart: '2026-10-11' },
  })));
  const limited = rebuild({ regionNodes: [200, 400] });
  assert.equal(limited.best.quality[c.QUALITY.overtime], 56, 'explicit node limits still apply');
  const result = rebuild();
  assert(result.best.complete && !result.best.errors);
  assert.equal(result.best.quality[c.QUALITY.overtime], 48);
  assert.equal(result.best.quality[c.QUALITY.doubles], 0);
  assert.equal(result.operators.extended.tries, 1);
  for (const key of Object.keys(ns)) if (!key.startsWith('Wednesday__')) assert.deepEqual(result.best.week.ns[key], ns[key]);
});

test('optimizer: linked overtime saves eight hours without losing a 48-hour break', () => {
  // The complete 7B November week, using one-based roster numbers.
  const { employees, settings: cfg, excludedFromAutofill: excludedIds } = require('./fixtures/roster-2026-11-29.json');
  const id = n => employees[n - 1].id;
  const g = n => a(id(n)), m = n => a(id(n), 'Medical'), s = n => a(id(n), 'Scale'), sup = () => a(id(1), 'Supervisor');
  const grid = [
    [[g(14), g(11), g(9)],       [g(3), g(12)],         [g(10), g(8), g(4)]],
    [[sup(), m(2), g(11), s(3)], [m(12), g(14), s(4)],  [s(9), g(8), g(7)]],
    [[sup(), s(13), m(2), g(11)],[g(6), g(3), g(12)],   [s(9), g(7), g(8)]],
    [[sup(), s(13), m(2), g(14)],[s(3), m(12), g(6)],   [g(7), g(10), g(4)]],
    [[sup(), g(13), g(14), g(2)],[g(3), g(6), m(12)],   [g(7), g(10), s(9)]],
    [[sup(), g(2), g(14), g(13)],[g(6), g(12), g(4)],   [g(7), g(10), g(9)]],
    [[g(13), g(11), g(2)],       [g(6), g(9)],          [g(10), g(8), g(4)]],
  ];
  const ns = Object.fromEntries(grid.flatMap((row, i) => row.map((list, j) => [c.DAYS[i] + '__' + c.SHIFTS[j].id, list])));
  const handoffs = ['Sunday', 'Saturday'].flatMap(day => [
    { day, employeeId: id(8), type: 'early-arrival', position: 'Guard', sourceShiftId: 'third', targetShiftId: 'second', hours: 4 },
    { day, employeeId: id(11), type: 'late-stay', position: 'Guard', sourceShiftId: 'first', targetShiftId: 'second', hours: 4 },
  ]);
  const initial = { ns, handoffs, autoExtShifts: [] };
  const searchInput = { employees, cfg, excludedIds, weekStart: '2026-11-29' };
  const make = () => c.createScheduleOptimizer(c.hydrateOptimizerConfig({
    initial, searchInput, globalSearch: false, maxIterations: 1, budgets: { regionNodes: [1] },
  }));
  const result = run(make()), { week, quality, details } = result.best;
  assert.equal(result.initialQuality[c.QUALITY.overtime], 24);
  assert.equal(quality[c.QUALITY.overtime], 16);
  assert.equal(quality[c.QUALITY.doubles], 0);
  assert.equal(quality[c.QUALITY.recovery], 44);
  assert.equal(details.quickTurnarounds, 4);
  assert.equal(details.withoutKnown48hBreak, 5);
  assert(result.best.complete && !result.best.errors);
  assert(result.regionNodes <= 201);
  const spans = w => c.collectCoverageIntervals(w.ns, w.autoExtShifts, w.handoffs);
  assert(!spans(week).some(i => excludedIds.includes(i.employeeId)));
  for (const e of employees) if (c.employeeWorkPattern(e.id, spans(initial)).breaks48)
    assert(c.employeeWorkPattern(e.id, spans(week)).breaks48);
  const ids = rows => rows.map(a => a.employeeId).sort();
  const changed = Object.keys(ns).filter(k => ids(ns[k]).join() !== ids(week.ns[k]).join());
  assert.deepEqual(changed, ['Monday__second', 'Monday__third', 'Friday__second', 'Friday__third']);
  assert(week.ns.Monday__second.some(row => row.employeeId === id(5)));
  ns.Friday__second.find(row => row.employeeId === id(12)).locked = true;
  const locked = run(make());
  assert(locked.regionNodes <= 201);
  assert.deepEqual(locked.best.week.ns, ns);
});

test('optimizer: paired on-call extensions reduce team and peak OT without doubles', () => {
  // Complete September week from 7C-A. Numbers follow the anonymized roster.
  const { employees, cfg } = SCENARIOS['anon-15']();
  const id = n => employees[n - 1].id;
  const g = n => a(id(n)), scale = n => a(id(n), 'Scale'), sup = () => a(id(6), 'Supervisor');
  const grid = [
    [[scale(3), g(4), g(8)],       [g(15), g(7)],        [g(11), g(10), scale(12)]],
    [[sup(), scale(3), g(2), g(8)], [g(7), g(15), g(5)],  [g(11), g(10), g(14)]],
    [[sup(), scale(3), g(2), g(4)], [g(9), g(5), g(13)],  [g(11), g(10), g(14)]],
    [[sup(), scale(3), g(9), g(4)], [g(1), g(7), g(8)],   [g(11), g(14), scale(12)]],
    [[sup(), g(2), g(4), g(5)],     [g(7), g(15)],        [scale(12), g(8), g(14)]],
    [[sup(), scale(3), g(4), g(2)], [g(5), g(15), g(13)], [scale(12), g(14), g(10)]],
    [[g(2), g(8)],                 [g(15), g(5), g(7)],  [g(11), g(10), g(14)]],
  ];
  const ns = Object.fromEntries(grid.flatMap((row, i) => row.map((list, j) => [c.DAYS[i] + '__' + c.SHIFTS[j].id, list])));
  const handoff = (day, n, sourceShiftId, targetShiftId, type) => ({
    day, employeeId: id(n), hours: 4, position: n === 12 ? 'Scale' : 'Guard', sourceShiftId, targetShiftId, type,
  });
  const handoffs = [
    handoff('Thursday', 12, 'third', 'second', 'early-arrival'),
    handoff('Thursday', 2, 'first', 'second', 'late-stay'),
    handoff('Saturday', 12, 'third', 'first', 'late-stay'),
    handoff('Saturday', 5, 'second', 'first', 'early-arrival'),
    handoff('Sunday', 4, 'first', 'second', 'late-stay'),
    handoff('Sunday', 12, 'third', 'second', 'early-arrival'),
  ];
  const initial = { ns, handoffs, autoExtShifts: [] };
  const searchInput = { employees, cfg, weekStart: '2026-09-06' };
  const repair = () => run(c.createScheduleOptimizer(c.hydrateOptimizerConfig({
    initial, searchInput, globalSearch: false, maxIterations: 1, budgets: { regionNodes: [1] },
  })));
  const result = repair(), { week, quality } = result.best;
  const metrics = w => require('./tools/bench-scheduler').weekMetrics(c, employees, w);
  const before = metrics(initial), after = metrics(week);
  assert.deepEqual([before.totalOT, before.maxOT, before.longDuties], [24, 8, 6]);
  assert.deepEqual([after.totalOT, after.maxOT, after.longDuties], [16, 4, 10]);
  assert.deepEqual([after.doubles, after.shortTurnarounds, after.restDeficitHours, after.no48hBreak], [0, 4, 16, 6]);
  assert.equal(quality[c.QUALITY.recovery], 56);
  assert(result.best.complete && !result.best.errors && result.regionNodes <= 201);
  assert.deepEqual(week.handoffs.filter(h => h.employeeId === id(9)).map(h => h.day), ['Tuesday', 'Wednesday']);
  assert(![...Object.values(week.ns).flat(), ...week.handoffs].some(r => r.locked));
  // The extra-OT alternative is available for review only. It must never
  // replace the optimizer's 16h result or mutate its paired extensions.
  const ctx = c.hydrateOptimizerConfig({searchInput}).context;
  const review = c.preferenceTradeoffSteps(week, ctx);
  let step;
  do { step = review.next(); } while (!step.done);
  const { base, choices } = step.value;
  const [retained, option] = choices;
  assert.deepEqual(choices.map(x => [x.extra, x.losesAll, x.quality[c.QUALITY.preferences]]),
    [[8, false, 76], [8, true, 68]]);
  assert.equal(retained.changes.length, 3);
  assert(retained.affected.every(e => e.after > 0));
  assert(retained.affected.some(e => e.before === 16 && e.after === 8));
  assert.equal(retained.details.maxOvertime, 8);
  assert.deepEqual(retained.week.handoffs, week.handoffs);
  assert.equal(ctx.validateSchedule(retained.week.ns, retained.week.autoExtShifts, employees, retained.week.handoffs)
    .filter(i => i.level === 'error').length, 0);
  assert.deepEqual([base[c.QUALITY.preferences], option.quality[c.QUALITY.preferences]], [84, 68]);
  assert.deepEqual([option.extra, option.details.maxOvertime, option.details.overtimeOther], [8, 8, 24]);
  assert.equal(option.changes.length, 2);
  assert(option.affected.some(e => e.before === 8 && e.after === 0));
  assert.deepEqual(option.week.handoffs, week.handoffs);
  assert.deepEqual(metrics(week), after);
  assert.equal(ctx.validateSchedule(option.week.ns, option.week.autoExtShifts, employees, option.week.handoffs)
    .filter(i => i.level === 'error').length, 0);
  const capped = {...searchInput, cfg:{...cfg, maxOvertimeHours:4}};
  const restricted = c.preferenceTradeoffSteps(week, c.hydrateOptimizerConfig({searchInput:capped}).context);
  do { step = restricted.next(); } while (!step.done);
  assert.deepEqual(step.value.choices, [], 'the extra transfer cannot bypass a four-hour cap');
  ns.Tuesday__second.find(r => r.employeeId === id(9)).locked = true;
  const locked = repair();
  assert.deepEqual(locked.best.week.ns, ns);
  assert.deepEqual(locked.best.week.handoffs, handoffs);
});

test('optimizer: a week whose overtime equals the floor is proven best without exhausting the search', () => {
  const roster = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'roster-2026-10-15.json'), 'utf8'));
  const week = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'roster-2026-10-15-week-48h.json'), 'utf8'));
  const cfg = { maxConsecutiveShifts: 6, maxConsecutiveNights: 6, minRestHours: 8, ...(roster.settings || {}) };
  const Q = c.QUALITY, initial = { ns: week.ns, autoExtShifts: week.autoExtShifts, handoffs: week.handoffs };
  assert.equal(c.scheduleQuality(initial, roster.employees, cfg, {})[Q.overtime], 48);
  const opt = c.createScheduleOptimizer(c.hydrateOptimizerConfig({ mode: 'balanced', seed: 3, deterministic: true, idleIterations: 1e9, maxIterations: 1, initial, initialLabel: 'Exact week', previousWeekKnown: false,
    searchInput: { weekStart: week.weekStart, employees: roster.employees, cfg, schedule: {}, extShifts: [], handoffs: [], trainingBlocks: [], timeOffReqs: [],
      weekAvailability: null, history: [], empPatterns: {}, excludedIds: [], fairnessHistory: {} } }));
  const s = run(opt);
  assert.equal(s.search.optimization.floorDetails.floor, 48, 'the current roster needs at least 48 h of overtime');
  assert.equal(s.proof.kind, 'proven-selected');
  assert(s.proof.byFloor && /lowest possible/.test(s.proof.text));
  assert.equal(s.best.quality[Q.overtime], 48);
});

test('overtime cap (Settings): a hard weekly limit for everyone, bent only by an agreed waiver', () => {
  const x = e('x'), ns = Object.fromEntries(c.DAYS.slice(0, 6).map(d => [d + '__first', [a('x')]])); // 48h
  const types = (emp, sched, cfgArg) => c.employeePolicyIssues(emp, sched, cfgArg, {}).map(i => i.type);
  assert(!types(x, ns, cfg).includes('overtime_cap'), 'no cap by default');
  assert(types(x, ns, { ...cfg, maxOvertimeHours: 4 }).includes('overtime_cap'));
  assert(!types(x, ns, { ...cfg, maxOvertimeHours: 8 }).includes('overtime_cap'), '8h of overtime is within an 8h cap');
  const blocked = types({ ...x, overtimePref: 'blocked' }, ns, { ...cfg, maxOvertimeHours: 4 });
  assert(blocked.includes('no_overtime') && !blocked.includes('overtime_cap'), 'No OT is reported once, as No OT');
  const ask = { ...a('x', 'Guard', true), waiver: { rules: ['overtime_cap'], note: 'agreed one-time ask' } };
  const waived = { ...ns, Friday__first: [ask] };
  assert(!types(x, waived, { ...cfg, maxOvertimeHours: 4 }).includes('overtime_cap'), 'a manager-agreed waiver bends the cap for that duty');
  assert(types(x, { ...ns, Saturday__first: [ask] }, { ...cfg, maxOvertimeHours: 4 }).includes('overtime_cap'), 'the other six duties still count as 48h against the 44h limit');
  assert.equal(c.weeklyHourCeiling(x, { maxOvertimeHours: 12 }), 52);
  assert.equal(c.weeklyHourCeiling({ ...x, overtimePref: 'blocked' }, { maxOvertimeHours: 12 }), 40);
  assert.equal(c.weeklyHourCeiling(x, {}), Infinity);
  // Without the part-timer the tight roster needs 24h of overtime: with an 8h cap, three people.
  const roster = tightRoster().filter(p => p.id !== 'p'), capped = { ...cfg, maxOvertimeHours: 8 };
  const r = finish(c.createCompleteScheduleSearch({ weekStart: '2026-09-06', employees: roster, cfg: capped, optimizeOvertime: true }));
  assert.equal(r.status, 'feasible');
  const w = r.solution, over = roster.map(p => c.weeklyEmployeeHours(p, w.ns, w.autoExtShifts, w.handoffs, {}).overtimeHours);
  assert(Math.max(...over) <= 8, 'nobody past the cap: ' + over.join(','));
  assert.equal(over.reduce((n, v) => n + v, 0), 24);
  assert.deepEqual(c.validateAssignmentPolicy(w.ns, roster, capped, { extShifts: w.autoExtShifts, handoffs: w.handoffs }).filter(i => i.level === 'error'), []);
});

test('a duty overlapping the same person\'s carried-over work is a rule error or allowed (Settings)', () => {
  const ns = { Sunday__first: [a('e0')] }, x = e('e0'), opts = { extShifts: [carry], handoffs: [] };
  const issues = cfgArg => c.employeePolicyIssues(x, ns, cfgArg, opts).filter(i => i.type === 'carry_in_overlap');
  assert.equal(issues(cfg).length, 1, 'default: rule error');
  assert.equal(issues({ ...cfg, carryInOverlap: 'error' }).length, 1);
  assert.equal(issues({ ...cfg, carryInOverlap: 'allow' }).length, 0);
  // Saving strips new rows inside one's own carried-over work only when the overlap is an error.
  assert.equal(c.newRowsInsideOwnExtended({}, ns, [carry], cfg).length, 1);
  assert.equal(c.newRowsInsideOwnExtended({}, ns, [carry], { ...cfg, carryInOverlap: 'allow' }).length, 0);
  // Allowed: this week's hours count only this week's duty, and coverage counts the person once.
  assert.equal(c.weeklyEmployeeHours(x, ns, [carry], [], {}).workedHours, 8);
  const cov = c.analyzeShiftCoverage('Sunday', 'first', ns, [x], [carry], []);
  assert(cov.segments.every(sg => sg.filled <= 1), 'one person, counted once per hour');
});

// Search focus, weeks to keep and the sortable Weeks found list (2026-11-30).
const qv = o => { const q = Array(14).fill(0); for (const [k, x] of Object.entries(o)) q[c.QUALITY[k]] = x; return q; };
test('search focus: "fewest changes" ranks preferences, then day changes, right after overtime', () => {
  const F = 'fewest-changes', cmpF = (x, y) => c.compareScheduleQuality(c.focusedQuality(x, F), c.focusedQuality(y, F));
  const calm = qv({ overtime: 8, doubles: 3, preferences: 1 }), tidy = qv({ overtime: 8, doubles: 0, preferences: 4 });
  assert(c.compareScheduleQuality(tidy, calm) < 0, 'standard: fewer doubles wins');
  assert(cmpF(calm, tidy) < 0, 'fewest changes: fewer preference conflicts wins');
  // Overtime and everything above it keep their place.
  assert(cmpF(qv({ overtime: 8, preferences: 9 }), qv({ overtime: 16 })) < 0);
  assert(cmpF(qv({ shortfall: 1 }), qv({ overtime: 40, preferences: 20 })) > 0);
  // Day changes = changes from the grid plus shift switches.
  assert(cmpF(qv({ changes: 2, transitions: 1 }), qv({ changes: 1, transitions: 3 })) < 0);
  assert.equal(c.searchFocus({}), 'standard'); assert.equal(c.searchFocus({ searchFocus: 'nonsense' }), 'standard');
  assert.deepEqual(c.focusedQuality(calm, 'standard'), calm);
  const r = c.explainRanking(tidy, calm, F);
  assert.equal(r.decidedBy, 'preferences'); assert.match(r.text, /^Ranks below: preference conflicts 4 vs 1/);
  assert.equal(c.explainRanking(qv({ changes: 4 }), qv({ transitions: 1 }), F).decidedBy, 'dayChanges');
});

test('search focus: the optimizer picks the best week by the focus, whatever order weeks arrive in', () => {
  const pool = run(optimizerFor(autofill, { iterations: 6, globalSearch: false })).candidates.filter(x => x.complete).map(x => x.week);
  assert(pool.length >= 2, 'fixture needs two valid weeks');
  const F = 'fewest-changes', q = w => c.scheduleQuality(w, sc.employees, sc.cfg, {});
  const want = pool.reduce((b, w) => c.compareScheduleQuality(c.focusedQuality(q(w), F), c.focusedQuality(q(b), F)) < 0 ? w : b);
  for (const order of [pool, [...pool].reverse()]) {
    const o = optimizerFor(null, { globalSearch: false, cfg: { searchFocus: F } });
    for (const w of order) o.offer(w, 'test');
    const snap = o.snapshot();
    assert.deepEqual(snap.best.quality, q(want)); assert.equal(snap.focus, F);
  }
});

test('weeks to keep: more weeks listed, the search itself unchanged', () => {
  const six = run(optimizerFor(autofill, { weeksToKeep: 6 })), more = run(optimizerFor(autofill, { weeksToKeep: 20 }));
  assert.deepEqual(more.best.quality, six.best.quality, 'same search, same best week');
  assert.equal(more.iterations, six.iterations);
  assert(six.candidates.length <= 6 && more.candidates.length <= 20 && more.candidates.length >= six.candidates.length);
  assert(more.candidates.some(x => x.id === more.best.id), 'the best week is always listed');
  for (let i = 0; i < more.candidates.length; i++) for (let j = i + 1; j < more.candidates.length; j++)
    assert(c.weekDistance(more.candidates[i].week, more.candidates[j].week) >= 4, 'listed weeks differ meaningfully');
  assert.equal(c.weeksToKeep({}), 12); assert.equal(c.weeksToKeep({ weeksToKeep: 20 }), 20); assert.equal(c.weeksToKeep({ weeksToKeep: 7 }), 12);
});

test('changes from the grid: nothing counts when the grid was empty', () => {
  const q = base => c.scheduleQuality(autofill, sc.employees, sc.cfg, {}, base)[c.QUALITY.changes];
  assert.equal(q({}), 0); assert.equal(q({ Monday__first: [] }), 0);
  const one = JSON.parse(JSON.stringify(autofill.ns)); one.Monday__first = one.Monday__first.slice(1);
  assert.equal(q(one), 1); assert.equal(q(autofill.ns), 0);
});

test('Weeks found sorting: complete weeks first, then the chosen measure, ties by the search ranking', () => {
  const wk = (id, s, complete = true) => ({ id, complete, errors: complete ? 0 : 1, summary: { quality: qv(s), ...s } });
  const weeks = [wk('a', { overtime: 8, preferences: 5, changes: 6, transitions: 0 }), wk('b', { overtime: 16, preferences: 1, changes: 2, transitions: 2 }),
    wk('c', { overtime: 8, preferences: 2, changes: 0, transitions: 2 }), wk('x', { coverage: 8, preferences: 0, changes: 0, transitions: 0 }, false)];
  const ids = (by, focus) => c.sortFoundWeeks(weeks, by, focus).map(w => w.id).join('');
  assert.equal(ids('best'), 'acbx');
  assert.equal(ids('preferences'), 'bcax'); assert.equal(ids('dayChanges'), 'cbax'); assert.equal(ids('overtime'), 'acbx');
  assert.equal(ids('best', 'fewest-changes'), 'cabx');
  assert.equal(weeks.map(w => w.id).join(''), 'abcx', 'the list itself is not reordered');
});
