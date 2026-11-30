"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {buildScheduleExportModel: build, scheduleExportDutyLabel: label, scheduleExportXml: xml,
  scheduleExportHtml: preview, SCHEDULE_EXPORT_COLORS: C, scheduleViewSnapshot, DAYS} = require('./load-core');
const emp = (id, extra = {}) => ({id,name:`Sample ${id}`,qualifications:['Guard'],employmentType:'part-time',...extra});
const asgn = (employeeId,position='Guard') => ({employeeId,position});
const input = extra => ({weekStart:'2026-09-13',employees:[emp('a'),emp('b')],schedule:{},...extra});
const model = extra => build(input(extra),'2026-09-15');
const person = (m,id='a') => m.employeeRows.find(r=>r.emp.id===id);
const text = (m,day,id='a') => person(m,id).cells[DAYS.indexOf(day)].value;

test('standard codes describe actual hours, including doubles and unusual early arrivals', () => {
  for (const [start,end,code] of [[6,14,'1'],[14,22,'2'],[22,30,'3'],[6,18,'12A'],[18,30,'12P'],
    [6,22,'1+2'],[14,30,'2+3'],[2,14,'2A-2P'],[10,22,'10A-10P'],[22,34,'10P-10A'],[5.5,14,'5:30A-2P']]) {
    assert.equal(label({start,end}),code);
  }
});

test('both halves of day and night pairs use individual 12A / 12P labels', () => {
  for (const [pairId,a,b] of [['day','12A','12P'],['night','12P','12A']]) {
    const m=model({extShifts:[{day:'Sunday',pairId,empAId:'a',empBId:'b'}]});
    assert.equal(text(m,'Sunday','a'),a); assert.equal(text(m,'Sunday','b'),b);
    assert.equal(person(m).workedHours,12);
  }
});

test('four-hour late stay and early arrival become 12A and 12P; totals include both', () => {
  const m=model({employees:[emp('a',{qualifications:['Guard','Scale']}),emp('b')],schedule:{Monday__first:[asgn('a','Scale')],Monday__third:[asgn('b')]},handoffs:[
    {day:'Monday',sourceShiftId:'first',targetShiftId:'second',employeeId:'a',type:'late-stay',hours:4},
    {day:'Monday',sourceShiftId:'third',targetShiftId:'second',employeeId:'b',type:'early-arrival',hours:4},
  ]});
  assert.equal(text(m,'Monday'),'12A-'); assert.equal(text(m,'Monday','b'),'12P');
  assert.equal(person(m).workedHours,12); assert.equal(person(m,'b').workedHours,12);
  assert.equal(m.sheets[1].rows[3].cells[1].value,24);
});

test('short handoffs preserve their true times and orphan handoffs contribute no hours', () => {
  const m=model({schedule:{Monday__first:[asgn('a')]},handoffs:[
    {day:'Monday',sourceShiftId:'first',targetShiftId:'second',employeeId:'a',type:'late-stay',hours:2},
    {day:'Tuesday',sourceShiftId:'first',targetShiftId:'second',employeeId:'a',type:'late-stay',hours:4},
  ]});
  assert.equal(text(m,'Monday'),'6A-4P'); assert.equal(text(m,'Tuesday'),'x');
  assert.equal(person(m).workedHours,10);
});

test('split pair second half displays on its actual start day and week-edge work remains visible', () => {
  const m=model({extShifts:[{day:'Monday',pairId:'split',empAId:'a',empBId:'b'}]});
  assert.equal(text(m,'Monday','b'),'x'); assert.equal(text(m,'Tuesday','b'),'2A-2P');
  const edge=model({extShifts:[{day:'Saturday',pairId:'split',empAId:'a',empBId:'b'}]});
  assert.equal(text(edge,'Saturday','b'),'Next Sun: 2A-2P'); assert.equal(person(edge,'b').workedHours,12);
});

test('handoff over midnight belongs to the following day source duty', () => {
  const m=model({schedule:{Monday__first:[asgn('a')]},handoffs:[
    {day:'Sunday',sourceShiftId:'first',targetShiftId:'third',employeeId:'a',type:'early-arrival',hours:4},
  ]});
  assert.equal(text(m,'Sunday'),'x'); assert.equal(text(m,'Monday'),'2A-2P');
  assert.equal(person(m).workedHours,12);
});

test('mirrored extended assignments and duplicate handoffs do not double-count work', () => {
  const handoff={day:'Monday',sourceShiftId:'first',targetShiftId:'second',employeeId:'b',type:'late-stay',hours:4};
  const m=model({schedule:{Sunday__first:[asgn('a')],Sunday__second:[asgn('a')],Monday__first:[asgn('b')]},
    extShifts:[{day:'Sunday',pairId:'day',empAId:'a'}],handoffs:[handoff,handoff]});
  assert.equal(text(m,'Sunday'),'12A'); assert.equal(person(m).workedHours,12);
  assert.equal(text(m,'Monday','b'),'12A'); assert.equal(person(m,'b').workedHours,12);
});

test('medical name shading follows qualifications; the shift\'s medic is shaded blue on that day', () => {
  const m=model({employees:[emp('a',{qualifications:['Medical'],requiredShift:'third'}),emp('b',{requiredShift:'first'})],
    schedule:{Sunday__third:[asgn('a','Medical')],Sunday__first:[asgn('b')]}});
  assert.equal(person(m).nameFill,C.medical); assert.notEqual(person(m,'b').nameFill,C.medical);
  assert.equal(person(m).cells[0].fill,C.medic, 'a is the only Medic on Sunday third');
  assert.equal(person(m,'b').cells[0].mark,''); assert([C.white,C.band].includes(person(m,'b').cells[0].fill));
});

test('an extended duty retains an explicitly mirrored Scale assignment', () => {
  const m=model({employees:[emp('a',{qualifications:['Guard','Scale']}),emp('b')],schedule:{Sunday__first:[asgn('a','Scale')]},extShifts:[{day:'Sunday',pairId:'day',empAId:'a'}]});
  assert.equal(text(m,'Sunday'),'12A-'); assert.equal(person(m).workedHours,12);
});

test('approved leave is green; leave conflicts never hide work and receive attention color', () => {
  const timeOffReqs=[{empId:'a',type:'single_day',status:'approved',startDate:'2026-09-14'}];
  const off=model({timeOffReqs});
  assert.equal(text(off,'Monday'),'Off'); assert.equal(person(off).cells[1].fill,C.leave);
  const conflict=model({timeOffReqs,schedule:{Monday__first:[asgn('a')]}});
  assert.equal(text(conflict,'Monday'),'1\nOff'); assert.equal(person(conflict).cells[1].fill,C.attention);
});

test('partial leave and training retain exact times without marking the whole day off', () => {
  const m=model({schedule:{Monday__second:[asgn('a')]},timeOffReqs:[
    {empId:'a',type:'partial',timeMode:'range',status:'approved',startDate:'2026-09-14',startTime:'06:30',endTime:'10:00'}],
    trainingBlocks:[{empId:'b',day:'Monday',startHour:8.5,durationHours:2}]});
  assert.equal(text(m,'Monday'),'2\nOff 6:30A-10A');
  assert.equal(text(m,'Monday','b'),'Class 8:30A-10:30A');
  assert.equal(person(m).workedHours,8); assert.equal(person(m,'b').workedHours,0);
});

test('worked hours, PTO credits, overtime total and full-time status remain distinct', () => {
  const schedule=Object.fromEntries(DAYS.slice(0,6).map(d=>[`${d}__first`,[asgn('a'),...(d!=='Sunday'&&d!=='Friday'?[asgn('b')]:[])]]));
  const m=model({employees:[emp('a'),emp('b',{employmentType:'full-time'})],schedule,
    timeOffReqs:[{empId:'b',type:'vacation',status:'approved',startDate:'2026-09-13',ptoHoursByDate:{'2026-09-13':8}}]});
  assert.equal(person(m).workedHours,48); assert.equal(m.totalOvertime,8);
  assert.equal(person(m,'b').workedHours,32); assert.equal(person(m,'b').creditedHours,40);
  assert.equal(person(m,'b').status,'Scheduled');
  // As on the paper schedule: vacation reads "Off", and the hours say what makes up 40.
  assert.equal(text(m,'Sunday','b'),'Off'); assert.equal(person(m,'b').hoursText,'32+PTO');
  assert.equal(person(m).hoursText,48);
});

test('yellow marks a shift longer than 8 hours; weekly overtime shows in the hours and the OT total', () => {
  assert.equal(C.overtime,'#FFFF00');
  const six=model({schedule:Object.fromEntries(DAYS.slice(0,6).map(d=>[`${d}__first`,[asgn('a')]]))});
  assert(person(six).cells.every(c=>c.mark!=='overtime'),'six 8-hour shifts: no yellow');
  assert.equal(person(six).hoursText,48); assert.equal(six.totalOvertime,8);
  // Like the paper's 52-hour week: five second shifts (40 h), then a 12-hour Saturday.
  const extra=model({schedule:Object.fromEntries(DAYS.slice(0,5).map(d=>[`${d}__second`,[asgn('a')]])),
    extShifts:[{day:'Saturday',pairId:'day',empAId:'a'}]});
  assert.equal(person(extra).workedHours,52);
  assert.deepEqual(person(extra).cells.map(c=>c.mark==='overtime'),[false,false,false,false,false,false,true]);
  assert.equal(person(extra).cells[6].fill,C.overtime); assert.equal(extra.totalOvertime,12);
  // A long shift is yellow whatever the week's total; a 2-hour late stay makes a 10-hour shift.
  const short=model({schedule:{Monday__first:[asgn('a')]},extShifts:[{day:'Tuesday',pairId:'day',empAId:'a'}],
    handoffs:[{day:'Monday',sourceShiftId:'first',targetShiftId:'second',employeeId:'a',type:'late-stay',hours:2}]});
  assert.equal(person(short).workedHours,22);
  assert.deepEqual(person(short).cells.map(c=>c.mark==='overtime'),[false,true,true,false,false,false,false]);
});

test('historical snapshot uses its saved roster, week, handoffs and leave rather than live state', () => {
  const saved=input({employees:[emp('old')],schedule:{Monday__first:[asgn('old')]},handoffs:[
    {day:'Monday',sourceShiftId:'first',targetShiftId:'second',employeeId:'old',type:'late-stay',hours:4}]});
  const m=build(scheduleViewSnapshot(input({weekStart:'2026-09-20'}),saved),'2026-09-15');
  assert.equal(m.weekStart,'2026-09-13'); assert.equal(m.employeeRows.length,1);
  assert.equal(text(m,'Monday','old'),'12A'); assert.equal(person(m,'old').workedHours,12);
});

test('preview and Excel share labels, safe text, styles, and landscape printing', () => {
  const m=model({employees:[emp('a',{name:'=1+1 <script>&"'})],extShifts:[{day:'Sunday',pairId:'day',empAId:'a'}]});
  const html=preview(m), workbook=xml(m);
  for (const output of [html,workbook]) {
    assert(output.includes('12A')); assert(output.includes('Medical')); assert(output.includes('Requested Off'));
    assert(output.includes('DRAFT')); assert(!output.includes('<script>'));
    assert(output.includes('&lt;script&gt;&amp;&quot;'));
  }
  assert(workbook.includes('<Data ss:Type="Number">12</Data>'));
  assert(workbook.includes('<Data ss:Type="String">=1+1'));
  assert(workbook.includes('x:Orientation="Landscape"'));
  assert(workbook.includes('<FitWidth>1</FitWidth>')); assert(workbook.includes('<FitHeight>1</FitHeight>'));
  assert(workbook.includes('2026')); assert(!workbook.includes('2024'));
});

test('save callback receives the preview model and filenames use its week', async () => {
  const source=fs.readFileSync(__dirname+'/ShiftScheduler_latest loop.html','utf8');
  const start=source.indexOf('async function exportToExcel('),end=source.indexOf('// ── Weekending Payroll Export',start);
  let contents, options;
  const window={showSaveFilePicker:async opts=>{options=opts;return {createWritable:async()=>({write:async blob=>{contents=await blob.text();},close:async()=>{}})};}};
  const save=new Function('scheduleExportXml','window','Blob',source.slice(start,end)+';return exportToExcel;')(xml,window,Blob);
  const m=model({schedule:{Monday__first:[asgn('a')]}});
  assert.equal(await save(m),true); assert.equal(options.suggestedName,'ShiftSchedule_2026-09-13.xls');
  assert.equal(contents,xml(m));
  window.showSaveFilePicker=async()=>{throw Object.assign(new Error('cancel'),{name:'AbortError'});};
  assert.equal(await save(m),false);
  window.showSaveFilePicker=async()=>{throw new Error('disk full');};
  await assert.rejects(save(m),/disk full/);
});

test('invalid week is rejected rather than quietly exporting an invented date', () => {
  assert.throws(()=>model({weekStart:''}),/valid schedule week/);
});

// One Medic (blue) and one Scale ("-") per shift per day, for checking coverage at a glance.
const all = (id, extra = {}) => emp(id, {qualifications:['Guard','Scale','Medical'], employmentType:'full-time', ...extra});
const scaleMark = value => String(value).split('\n').some(line => line.endsWith('-'));
const marks = (m, day) => ({
  blue: m.employeeRows.filter(r => r.cells[DAYS.indexOf(day)].fill === C.medic).map(r => r.emp.id),
  scale: m.employeeRows.filter(r => scaleMark(r.cells[DAYS.indexOf(day)].value)).map(r => r.emp.id) });

test('exactly one Medic and one Scale are marked per shift, preferring assigned positions and two different people', () => {
  const employees = [all('a'), all('b'), all('c')];
  const assigned = build({weekStart:'2026-09-13', employees, schedule:{Monday__first:[asgn('a','Guard'),asgn('b','Scale'),asgn('c','Medical')]}}, '2026-09-15');
  assert.deepEqual(marks(assigned,'Monday'), {blue:['c'], scale:['b']});
  assert.equal(text(assigned,'Monday','b'), '1-'); assert.equal(text(assigned,'Monday','c'), '1');
  // Nobody assigned a role: one of each, different people, and the same pick every time.
  const input2 = {weekStart:'2026-09-13', employees, schedule:{Monday__first:[asgn('a'),asgn('b'),asgn('c')]}};
  const first = marks(build(input2,'2026-09-15'),'Monday'), again = marks(build(input2,'2026-09-15'),'Monday');
  assert.equal(first.blue.length, 1); assert.equal(first.scale.length, 1);
  assert.notEqual(first.blue[0], first.scale[0]);
  assert.deepEqual(again, first, 'the same week always shows the same picks');
});

test('a single dual-qualified person holds both roles; the supervisor post and trainees never do', () => {
  const employees = [all('a'), emp('g1'), emp('g2'), all('s', {qualifications:['Supervisor','Scale','Medical']}), all('t', {inTraining:true})];
  const m = build({weekStart:'2026-09-13', employees, schedule:{Monday__first:[asgn('a'),asgn('g1'),asgn('g2'),asgn('s','Supervisor'),asgn('t')]}}, '2026-09-15');
  assert.deepEqual(marks(m,'Monday'), {blue:['a'], scale:['a']});
  assert.equal(text(m,'Monday'), '1-');
});

test('a role covered in two halves by extensions marks both halves; an uncovered role marks no one', () => {
  // Monday second has no Scale of its own: a stays late (14-18), b arrives early (18-22).
  const employees = [all('a'), all('b'), emp('g')];
  const week = {weekStart:'2026-09-13', employees, schedule:{Monday__first:[asgn('a')],Monday__third:[asgn('b')],Monday__second:[asgn('g')]}, handoffs:[
    {day:'Monday',sourceShiftId:'first',targetShiftId:'second',employeeId:'a',type:'late-stay',hours:4},
    {day:'Monday',sourceShiftId:'third',targetShiftId:'second',employeeId:'b',type:'early-arrival',hours:4}]};
  const scale = require('./load-core').shiftRoleHolders(week)
    .filter(h => h.day === 'Monday' && h.shiftId === 'second' && h.role === 'Scale').map(h => [h.employeeId, h.start % 24, h.end % 24]);
  assert.deepEqual(scale, [['a',14,18],['b',18,22]]);
  const none = build({weekStart:'2026-09-13', employees:[emp('g1'),emp('g2')], schedule:{Monday__first:[asgn('g1'),asgn('g2')]}}, '2026-09-15');
  assert.deepEqual(marks(none,'Monday'), {blue:[], scale:[]});
});

test('current roster, exact 48-hour week: every shift shows its Medic and its Scale, and each mark is a chosen holder', () => {
  const c = require('./load-core');
  const roster = JSON.parse(fs.readFileSync(__dirname + '/fixtures/roster-2026-10-15.json', 'utf8')).employees;
  const w = JSON.parse(fs.readFileSync(__dirname + '/fixtures/roster-2026-10-15-week-48h.json', 'utf8'));
  const week = {weekStart:w.weekStart, employees:roster, schedule:w.ns, extShifts:w.autoExtShifts, handoffs:w.handoffs};
  const m = build(week, '2026-11-29'), holders = c.shiftRoleHolders(week);
  for (const day of DAYS) for (const shiftId of ['first','second','third']) for (const role of ['Medical','Scale']) {
    const hs = holders.filter(h => h.day === day && h.shiftId === shiftId && h.role === role);
    assert.equal(hs.reduce((n, h) => n + h.end - h.start, 0), 8, `${day} ${shiftId} ${role} marked for the whole shift`);
    for (const h of hs) {
      const row = m.employeeRows.find(r => r.emp.id === h.employeeId);
      for (const d of row.duties.filter(d => d.start < h.end && d.end > h.start)) {
        const cell = row.cells[Math.max(0, Math.min(6, Math.floor(d.start / 24)))];
        assert(role === 'Medical' ? cell.fill === C.medic : scaleMark(cell.value), `${row.name} ${day} ${shiftId} ${role}: ${cell.value}`);
      }
    }
  }
  // Nobody else is marked: blue cells and dashes come only from chosen holders.
  for (const r of m.employeeRows) r.cells.forEach((cell, i) => {
    const mine = role => holders.some(h => h.role === role && h.employeeId === r.emp.id && r.duties.some(d => Math.max(0, Math.min(6, Math.floor(d.start / 24))) === i && d.start < h.end && d.end > h.start));
    assert.equal(cell.fill === C.medic, mine('Medical'), `${r.name} ${DAYS[i]} blue`);
    assert.equal(scaleMark(cell.value), mine('Scale'), `${r.name} ${DAYS[i]} dash`);
  });
});

// The layout of the site's paper schedule.
test('title reads like the paper schedule, with superscript ordinals in both the preview and the workbook', () => {
  const m=build({weekStart:'2026-11-29',employees:[emp('a')],schedule:{}},'2026-11-23');
  const title=m.sheets[0].rows[0].cells[0];
  assert.equal(title.value,'Nov 29th-Dec 5th'); assert.equal(title.fill,C.header); assert.equal(title.span,2);
  assert.equal(m.sheets[0].rows[0].cells[1].value,'Sunday\n29'); assert.equal(m.sheets[0].rows[0].cells[7].value,'Saturday\n5');
  assert(preview(m).includes('Nov 29<sup>th</sup>-Dec 5<sup>th</sup>'));
  assert(xml(m).includes('<ss:Data ss:Type="String" xmlns="http://www.w3.org/TR/REC-html40">Nov 29<Sup>th</Sup>-Dec 5<Sup>th</Sup></ss:Data>'));
  assert(xml(m).includes('<Data ss:Type="String">Sunday&#10;29</Data>'), 'line break kept in the workbook');
  const titleOf=weekStart=>build({weekStart,employees:[],schedule:{}},'2026-11-23').sheets[0].rows[0].cells[0].value;
  assert.equal(titleOf('2026-11-01'),'Nov 1st-Nov 7th'); assert.equal(titleOf('2026-11-08'),'Nov 8th-Nov 14th');
  assert.equal(titleOf('2026-11-15'),'Nov 15th-Nov 21st'); assert.equal(titleOf('2026-11-22'),'Nov 22nd-Nov 28th');
  assert.equal(titleOf('2026-08-30'),'Aug 30th-Sep 5th'); assert.equal(titleOf('2026-09-06'),'Sep 6th-Sep 12th');
  assert.equal(titleOf('2026-12-27'),'Dec 27th-Jan 2nd'); assert.equal(titleOf('2027-05-30'),'May 30th-Jun 5th');
  assert.equal(titleOf('2026-06-28'),'Jun 28th-Jul 4th'); assert.equal(titleOf('2026-10-11'),'Oct 11th-Oct 17th');
  assert.equal(titleOf('2026-10-18'),'Oct 18th-Oct 24th'); assert.equal(titleOf('2026-08-23'),'Aug 23rd-Aug 29th');
});

test('rows band white and grey, one blank row follows the first-shift group, and the footer matches the paper', () => {
  const employees=[emp('s',{qualifications:['Supervisor','Medical'],requiredShift:'first'}),emp('f',{requiredShift:'first'}),
    emp('n',{requiredShift:'second',qualifications:['Medical']}),emp('t',{requiredShift:'third'})];
  const schedule={Monday__first:[asgn('s','Supervisor'),asgn('f')],Monday__second:[asgn('n','Medical')],Monday__third:[asgn('t')]};
  const m=build({weekStart:'2026-11-29',employees,schedule},'2026-11-23'), rows=m.sheets[0].rows;
  const names=rows.map(r=>r.cells[0].value);
  assert.deepEqual(names.slice(0,9),['Nov 29th-Dec 5th','S. s','S. f','','S. n','S. t','','','']);
  // Banding counts every row under the header, the blank ones included.
  assert.deepEqual(rows.slice(1,7).map(r=>r.cells[2].fill),[C.white,C.band,C.white,C.band,C.white,C.band]);
  assert.equal(rows[1].cells[0].fill,C.medical,'a Medical-qualified name is blue'); assert.equal(rows[2].cells[0].fill,C.band);
  assert.equal(rows[4].cells[3].fill,C.medic,'n is Monday second\'s Medic');
  // No line between a name and its hours.
  assert.equal(rows[1].cells[0].borders,'TBL'); assert.equal(rows[1].cells[1].borders,'TBR');
  assert.equal(rows[1].cells[0].align,'Left'); assert.equal(rows[1].cells[1].align,'Right');
  const ot=rows[7]; assert.equal(ot.cells[1].value,'OT:0'); assert(ot.cells[1].italic); assert.equal(ot.cells[8].value,'11/23/2026');
  assert.equal(ot.cells[8].fill,C.overtime); assert.equal(ot.cells[2].fill,C.white,'the OT row continues the banding');
  const note=rows[8].cells.find(c=>c.fill===C.overtime);
  assert.equal(note.value,'Any changes to this schedule must be approved by a Supervisor in advance*');
  const legend=rows[rows.length-1].cells.map(c=>[c.value,c.fill]);
  assert.deepEqual(legend.slice(1,5),[['Medical',C.medical],['Overtime',C.overtime],['Attention',C.attention],['Requested Off',C.leave]]);
  assert.match(legend[6][0],/DRAFT/);
  assert.equal(rows[0].height,46); assert(rows.slice(1,6).every(r=>r.height>=24));
  assert.equal(m.sheets[0].widths.reduce((a,b)=>a+b,0),725);
});

test('someone with nothing this week has a blank row; a class shows green and explains short hours', () => {
  const m=model({employees:[emp('a'),emp('b'),emp('c')],schedule:{Monday__first:[asgn('b')],Tuesday__first:[asgn('c')]},
    trainingBlocks:[{empId:'b',day:'Wednesday',startHour:8,durationHours:8},{empId:'c',day:'Wednesday',startHour:8,durationHours:8}]});
  assert.equal(person(m).hoursText,''); assert(person(m).cells.every(c=>c.value===''));
  assert.equal(text(m,'Wednesday','b'),'Class'); assert.equal(person(m,'b').cells[3].fill,C.leave);
  assert.equal(person(m,'b').hoursText,'8+Class');
  const full=model({schedule:Object.fromEntries(DAYS.slice(0,5).map(d=>[`${d}__first`,[asgn('a')]])),
    trainingBlocks:[{empId:'a',day:'Saturday',startHour:8,durationHours:8}]});
  assert.equal(person(full).hoursText,40,'at 40 hours the class needs no explanation');
  assert.equal(text(full,'Saturday'),'Class');
});
