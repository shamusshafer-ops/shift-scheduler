'use strict';
// Call-Off Replacement Finder: eligibility must match the commit-time rule
// check, roles come from real coverage, OT preferences rank correctly, and the
// saved position reflects what the replacement actually covers.
const test=require('node:test'),assert=require('node:assert/strict'),core=require('./load-core');
const {buildCallOffList,callOffNeeds,scheduleChangeIssues,cellKey}=core;
const cfg={minRestHours:8,maxConsecutiveShifts:7,maxConsecutiveNights:7};
const options={extShifts:[],handoffs:[],ptoHoursByEmployee:{},empPatterns:{}};
const emp=(id,qualifications,extra={})=>({id,name:id,qualifications,employmentType:'full-time',overtimePref:'neutral',...extra});
const a=(employeeId,position)=>({employeeId,position});
// Five second-shift duties Tue–Sat = 40h already.
const fortyHours=id=>Object.fromEntries(['Tuesday','Wednesday','Thursday','Friday','Saturday'].map(d=>[cellKey(d,'second'),[a(id,'Guard')]]));
const merge=(...ss)=>{const out={};for(const s of ss)for(const[k,v]of Object.entries(s))out[k]=[...(out[k]||[]),...v];return out;};
const row=(list,id)=>list.find(c=>c.emp.id===id);
const baseShift={Monday__second:[a('dual','Guard'),a('scale','Scale'),a('guard','Guard')]};

test('the needed role comes from coverage, not the stored label: a Medic saved as "Guard" needs a Medic replacement',()=>{
 const roster=[emp('dual',['Guard','Medical']),emp('scale',['Scale']),emp('guard',['Guard']),emp('g2',['Guard']),emp('med',['Medical'])];
 const needs=callOffNeeds('Monday','second','dual',roster,baseShift,options);
 assert.deepEqual(needs.requiredRoles,['Medical']);
 const list=buildCallOffList('Monday','second','dual',roster,baseShift,cfg,options);
 assert.equal(row(list,'g2').eligible,false,'a guard-only replacement would leave the shift without a Medic');
 assert.match(row(list,'g2').reasons.join(' '),/Medical/);
 assert.equal(row(list,'med').eligible,true);
 assert.equal(row(list,'med').position,'Medical','saved as Medical, not Guard');
});

test('a guard call-off can be replaced by a specialist, who is saved in a position they hold',()=>{
 const roster=[emp('dual',['Guard','Medical']),emp('scale',['Scale']),emp('guard',['Guard']),emp('scale2',['Scale'])];
 const list=buildCallOffList('Monday','second','guard',roster,baseShift,cfg,options);
 assert.equal(row(list,'scale2').eligible,true);
 assert.equal(row(list,'scale2').position,'Scale','a Scale-only employee is never saved as Guard');
});

test('"Prefers OT" staff rank ahead of neutral staff going into overtime',()=>{
 const roster=[emp('dual',['Guard','Medical']),emp('scale',['Scale']),emp('guard',['Guard']),
  emp('neutral',['Guard','Medical']),emp('keen',['Guard','Medical'],{overtimePref:'preferred'})];
 const schedule=merge(baseShift,fortyHours('neutral'),fortyHours('keen'));
 const list=buildCallOffList('Monday','second','dual',roster,schedule,cfg,options).filter(c=>c.eligible);
 assert.deepEqual(list.map(c=>c.emp.id),['keen','neutral']);
 assert(row(list,'keen').tier<row(list,'neutral').tier);
});

test('part-time and on-call replacements over 40h rank by OT preference alongside full-time staff',()=>{
 const roster=[emp('dual',['Guard','Medical']),emp('scale',['Scale']),emp('guard',['Guard']),
  emp('pt',['Guard'],{employmentType:'part-time'}),emp('oc',['Guard'],{employmentType:'on-call',overtimePref:'preferred'}),
  emp('ft',['Guard'],{overtimePref:'preferred'})];
 const schedule=merge(baseShift,fortyHours('pt'),fortyHours('oc'),fortyHours('ft'));
 const find=settings=>buildCallOffList('Monday','second','guard',roster,schedule,settings,options);
 const list=find(cfg);
 assert.deepEqual(list.map(c=>[c.emp.id,c.tier,c.wouldOT]),[['ft',2,true],['oc',2,true],['pt',3,true]]);
 assert(row(list,'pt').flags.some(f=>f.label==='OT 40h → 48h'));
 assert(row(list,'oc').flags.some(f=>f.label==='Prefers OT 40h → 48h'));
 assert.equal(row(find({...cfg,defaultOvertimePref:'preferred'}),'pt').tier,2);
 const blocked=row(find({...cfg,defaultOvertimePref:'blocked'}),'pt');
 assert.equal(blocked.eligible,false);
 assert.match(blocked.reasons.join(' '),/No OT/);
});

test('the Finder agrees with OT review at 40h and 48h for part-time and on-call staff with PTO',()=>{
 for(const employmentType of ['part-time','on-call']){
  const roster=[emp('dual',['Guard','Medical']),emp('scale',['Scale']),emp('guard',['Guard']),emp('sub',['Guard'],{employmentType})];
  const credits={sub:8};
  for(const hours of [40,48]){
   const schedule=merge(baseShift,fortyHours('sub'));
   if(hours===40) delete schedule.Saturday__second;
   const candidate=row(buildCallOffList('Monday','second','guard',roster,schedule,cfg,{...options,ptoHoursByEmployee:credits}),'sub');
   const ns={...schedule,Monday__second:[...baseShift.Monday__second.slice(0,2),a('sub',candidate.position)]};
   const review=core.overtimeReviewItems(roster,{schedule},{ns},cfg,credits);
   assert.equal(candidate.projHrs,hours);
   assert.equal(candidate.wouldOT,review.some(item=>item.emp.id==='sub'));
   assert.equal(candidate.tier,hours===40?1:3);
  }
 }
});

test('No-OT staff who would pass 40h are not eligible',()=>{
 const roster=[emp('dual',['Guard','Medical']),emp('scale',['Scale']),emp('guard',['Guard']),emp('noot',['Guard','Medical'],{overtimePref:'blocked'})];
 const list=buildCallOffList('Monday','second','dual',roster,merge(baseShift,fortyHours('noot')),cfg,options);
 assert.equal(row(list,'noot').eligible,false);
 assert.match(row(list,'noot').reasons.join(' '),/No OT/);
});

test('every eligible candidate passes the same rule check the Assign button commits with',()=>{
 const roster=[emp('dual',['Guard','Medical']),emp('scale',['Scale']),emp('guard',['Guard']),emp('med',['Medical']),
  emp('noot',['Guard','Medical'],{overtimePref:'blocked'}),emp('pt',['Guard','Medical'],{employmentType:'on-call',maxShiftsPerWeek:1}),
  emp('blocked',['Guard','Medical'],{blockedShifts:['second']}),emp('trainee',['Guard','Medical'],{inTraining:true})];
 const schedule=merge(baseShift,fortyHours('noot'),{Sunday__first:[a('pt','Guard')]});
 const list=buildCallOffList('Monday','second','dual',roster,schedule,cfg,options);
 for (const c of list) {
  const without=schedule.Monday__second.filter(x=>x.employeeId!=='dual');
  const after={...schedule,Monday__second:[...without,{employeeId:c.emp.id,position:c.position || 'Guard'}]};
  const blocked=scheduleChangeIssues(schedule,after,roster,cfg,options).length>0;
  if (c.eligible) assert.equal(blocked,false,c.emp.id+' is listed but the commit would reject it');
 }
 for (const id of ['noot','pt','blocked','trainee']) assert.equal(row(list,id).eligible,false,id);
 assert.equal(row(list,'med').eligible,true);
});

test('a 12-hour employee already covering Sunday first cannot replace its guard',()=>{
 const roster=[emp('off',['Guard']),emp('med',['Medical']),emp('scale',['Scale','Guard'],{ext12hPref:'day'}),emp('backup',['Guard'])];
 const schedule={Sunday__first:[a('off','Guard'),a('med','Medical')]};
 const extShifts=[{day:'Sunday',pairId:'day',empAId:'scale'}];
 const list=buildCallOffList('Sunday','first','off',roster,schedule,cfg,{...options,extShifts});
 assert.deepEqual(list.filter(c=>c.eligible).map(c=>c.emp.id),['backup']);
 assert.match(row(list,'scale').reasons.join(' '),/already covers/i);
 const after={Sunday__first:[a('med','Medical'),a('backup',row(list,'backup').position)]};
 assert.equal(core.analyzeShiftCoverage('Sunday','first',after,roster,extShifts).ok,true);
});

test('a swing ending at 10 AM blocks the next morning opening but leaves later shifts available',()=>{
 const roster=[emp('swing',['Guard'],{swingEligible:['swing-10p-10a']})];
 const extShifts=[{day:'Sunday',pairId:'swing-10p-10a',empAId:'swing'}];
 const find=shift=>buildCallOffList('Monday',shift,null,roster,{},{...cfg,carryInOverlap:'allow'},{...options,extShifts})[0];
 assert.equal(find('first').eligible,false);
 assert.match(find('first').reasons.join(' '),/already covers/i);
 assert.equal(find('third').eligible,true);
});

test('the Finder respects the carry-in overlap setting used by Assign',()=>{
 const roster=[emp('prior',['Guard'])],extShifts=[{employeeId:'prior',carryIn:true,start:-2,end:10}];
 const find=carryInOverlap=>buildCallOffList('Sunday','first',null,roster,{},{...cfg,carryInOverlap},{...options,extShifts})[0];
 assert.equal(find('error').eligible,false);
 assert.equal(find('allow').eligible,true);
});

test('a supervisor call-off is only backfilled by supervisors, into the supervisor seat',()=>{
 const roster=[emp('sup',['Supervisor','Guard']),emp('med',['Medical']),emp('scale',['Scale']),emp('guard',['Guard']),
  emp('sup2',['Supervisor','Guard']),emp('dual',['Guard','Medical'])];
 const schedule={Monday__first:[a('sup','Supervisor'),a('med','Medical'),a('scale','Scale'),a('guard','Guard')]};
 const list=buildCallOffList('Monday','first','sup',roster,schedule,cfg,options);
 assert.equal(row(list,'sup2').eligible,true);assert.equal(row(list,'sup2').position,'Supervisor');
 assert.equal(row(list,'dual').eligible,false);
});

test('a gap that already existed does not disqualify a replacement who cannot fill it',()=>{
 const roster=[emp('scale',['Scale']),emp('guard',['Guard']),emp('g2',['Guard']),emp('med',['Medical'])];
 const schedule={Monday__second:[a('scale','Scale'),a('guard','Guard')]}; // open seat, no Medic already
 const list=buildCallOffList('Monday','second',null,roster,schedule,cfg,options);
 assert.deepEqual(list.neededRoles,['Medical']);assert.deepEqual(list.requiredRoles,[]);
 assert.equal(row(list,'g2').eligible,true);
 assert.equal(row(list,'med').position,'Medical','a Medic filling the open seat is saved as Medical');
});

// Exercise the grid's real replacement and commit paths, including the OT staging step.
const html=require('node:fs').readFileSync(__dirname+'/ShiftScheduler_latest loop.html','utf8');
function replace(draft,roster,removeId,addId) {
 const {schedule,extShifts,handoffs,callOffs}=draft;
 let pending=null,applied=draft;
 const scope={...core,schedule,extShifts,handoffs,callOffs,employees:roster,cfg,policyOptions:options,
  scheduleState:draft,isReadOnly:false,manualInputIsCurrent:()=>true,assignLog:null,ptoHoursByEmployee:{},
  overtimeInputRef:{current:'test'},setPendingProposal:p=>{pending=p;},showAlert:()=>{},pushUndo:()=>{},
  setSchedule:f=>{applied={...draft,schedule:f(schedule)};},
  setWeekDraft:f=>{applied={...draft,...(typeof f==='function'?f(draft):f)};}};
 const code=html.slice(html.indexOf('  const dropOrphanedHandoffs ='),html.indexOf('  const commitExtendedChange ='))+
   html.slice(html.indexOf('  const executeCallOffReplacement ='),html.indexOf('  const getSwapViolations ='));
 const run=new Function(...Object.keys(scope),code+'return executeCallOffReplacement;')(...Object.values(scope));
 const ok=run('Monday','second',removeId,addId,'Guard');
 return {ok,applied,pending};
}
const backups=['A','B','C','D','E','F'].map(id=>emp(id,['Guard','Medical','Scale']));
const live=()=>({...core.emptyWeekDraft('2026-09-06'),schedule:{Monday__second:[a('A','Guard'),a('B','Guard'),a('C','Guard')]}});
const find=(draft,removeId,day='Monday',shift='second')=>buildCallOffList(day,shift,removeId,backups,draft.schedule,cfg,{...options,callOffs:draft.callOffs});

test('the first caller cannot be offered or assigned again for a second call-off on the same shift',()=>{
 const initial=live(),first=replace(initial,backups,'A','D').applied;
 assert.equal(row(find(first,'B'),'A').eligible,false);
 assert.match(row(find(first,'B'),'A').reasons.join(' '),/called off/i);
 assert.equal(row(find(first,'B'),'E').eligible,true);
 assert.equal(replace(first,backups,'B','A').ok,false);
 const second=replace(first,backups,'B','E').applied;
 assert.deepEqual(find(second,'C').filter(c=>c.eligible).map(c=>c.emp.id),['F']);
 const third=replace(second,backups,'C','F').applied;
 assert.equal(find(third,'D').some(c=>c.eligible),false,'no backups remain for the fourth call-off');
 const vacancy={...second,schedule:{Monday__second:second.schedule.Monday__second.slice(1)}};
 assert.equal(row(find(vacancy,null),'A').eligible,false,'opening a vacancy does not make a prior caller available');
 assert.equal(row(find(second,null,'Wednesday'),'A').eligible,true);
 assert.equal(row(find(second,null,'Monday','first'),'A').eligible,true);
 assert.deepEqual(initial,live());
 assert.deepEqual(second.schedule.Monday__second,[a('C','Guard'),a('D','Guard'),a('E','Guard')]);
});

test('a call-off follows its draft through week navigation without leaking to another week or publication',()=>{
 const first=replace(live(),backups,'A','D').applied;
 const away=core.scheduleWeekTransition(first,[],'2026-09-13');
 assert.equal(row(find(away,null),'A').eligible,true);
 const back=core.scheduleWeekTransition(away,away.history,first.weekStart);
 assert.equal(row(find(back,'B'),'A').eligible,false);
 assert.equal(Object.hasOwn(core.publicationSnapshot(back),'callOffs'),false);
});

test('open seats, failed changes and pending overtime never record a new call-off on the live draft',()=>{
 const draft=live();
 draft.schedule.Monday__second.pop();
 assert.equal(replace(draft,backups,null,'C').applied.callOffs,undefined);
 draft.schedule.Monday__second[0].locked=true;
 assert.equal(replace(draft,backups,'A','D').ok,false);
 assert.equal(draft.callOffs,undefined);
 const five=live();
 Object.assign(five.schedule,fortyHours('D'));
 const {pending,applied}=replace(five,backups,'A','D');
 assert(pending?.manual);
 assert.equal(applied,five);
 assert.equal(five.callOffs,undefined);
 const approved=core.resolveOvertimeProposal(pending,backups,pending.reviewItems,{D:true},{cfg,source:backups,validateSchedule:()=>[]});
 assert.equal(row(find({schedule:approved.ns,callOffs:approved.callOffs},'B'),'A').eligible,false);
});
