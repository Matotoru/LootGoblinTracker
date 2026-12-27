"use strict";
// Synthetic CPU measurement of status resolution only, not game FPS. No game,
// user progress, config, network or real saves are loaded.
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {readEncounterGroups,readRawEncounters,bindEncounterGroups}=require('../server/encounter_groups');
const {loadOverlayPinsCatalog}=require('../server/live_action_matcher');
const raw=readRawEncounters(),doc=readEncounterGroups(),pins=loadOverlayPinsCatalog();
const bind=bindEncounterGroups(doc,pins,raw),ids=pins.filter(p=>p.c==='encounters').map(p=>p.id);
const valid=v=>Number.isInteger(v)&&v>=0&&v<=2;
function priorManual(id,marks,statuses){
  const known=bind.affected(id).map(pinId=>valid(statuses[pinId])?statuses[pinId]:typeof marks[pinId]==='boolean'?(marks[pinId]?2:0):undefined).filter(valid);
  return known.length?Math.max(...known):undefined;
}
function priorStatus(id,marks,statuses,auto,sync){
  const group=bind.byPin.get(id),v=group&&auto[group.id];
  return priorManual(id,marks,statuses)??(sync&&group?.auto&&(v===1||v===2)?v:0);
}
const cases=Array.from({length:10},(_,i)=>{
  const marks=Object.create(null),statuses=Object.create(null),auto=Object.create(null);
  for(let n=0;n<ids.length;n++){
    if((n+i)%7===0)marks[ids[n]]=(n+i)%2===0;
    if((n+i)%9===0)statuses[ids[n]]=(n+i)%3;
  }
  for(const g of bind.groups.values())auto[g.id]=i%2+1;
  return [marks,statuses,auto,i%3!==0];
});
for(const c of cases)for(const id of ids)assert.equal(bind.effectiveStatus(id,...c),priorStatus(id,...c),id);
for(const g of bind.groups.values())for(const c of cases){
  const states=g.pins.map(p=>bind.effectiveStatus(p.id,...c));assert.equal(new Set(states).size,1,'inconsistent group state');
}
const iterations=1700;
function run(fn){let sum=0;for(let i=0;i<iterations;i++){const c=cases[i%cases.length];for(const id of ids)sum+=fn(id,...c);}return sum;}
function measure(fn){global.gc?.();const before=process.cpuUsage(),start=performance.now(),sum=run(fn);const cpu=process.cpuUsage(before);return {wallMs:+(performance.now()-start).toFixed(1),cpuMs:+((cpu.user+cpu.system)/1000).toFixed(1),sum};}
run(priorStatus);run(bind.effectiveStatus);const previous=[],current=[];
for(let i=0;i<5;i++){
  if(i%2){current.push(measure(bind.effectiveStatus));previous.push(measure(priorStatus));}
  else{previous.push(measure(priorStatus));current.push(measure(bind.effectiveStatus));}
  assert.equal(previous[i].sum,current[i].sum);
}
console.log(JSON.stringify({pins:ids.length,scans:iterations,parityChecks:cases.length*ids.length,previous,current},null,2));
